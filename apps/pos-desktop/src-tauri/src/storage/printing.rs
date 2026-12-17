use crate::storage::error::{map_rusqlite_error, StorageError};
use crate::storage::repository::StorageManager;
use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[derive(Debug, Clone, Serialize)]
pub struct PrintJob {
    pub print_job_id: String,
    pub order_id: String,
    pub payment_id: String,
    pub job_type: String,
    pub copy_number: i64,
    pub paper_width_mm: i64,
    pub status: String,
    pub attempt_count: i64,
    pub last_error: String,
    pub requested_by: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct ReprintInput {
    pub order_id: String,
    pub paper_width_mm: i64,
    pub idempotency_key: String,
}

pub trait PrinterPort {
    fn send(&self, content: &str, paper_width_mm: i64) -> Result<(), String>;
}

#[derive(Debug, Clone, Serialize)]
pub struct SystemPrinterInfo {
    pub name: String,
    pub is_default: bool,
}

#[cfg(target_os = "windows")]
pub fn list_system_printers() -> Result<Vec<SystemPrinterInfo>, String> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x08000000;
    let script = r#"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$defaultName = (Get-CimInstance Win32_Printer -Filter "Default = True" -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty Name)
$printers = Get-Printer -ErrorAction Stop | Select-Object -ExpandProperty Name
foreach ($p in $printers) {
  $flag = if ($p -eq $defaultName) { '1' } else { '0' }
  Write-Output "$flag|$p"
}
"#;
    let output = std::process::Command::new("powershell")
        .args(["-NoProfile", "-NonInteractive", "-Command", script])
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .map_err(|err| format!("Không thể gọi danh sách máy in Windows: {err}"))?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(if stderr.is_empty() {
            "Không thể đọc danh sách máy in Windows".to_string()
        } else {
            stderr
        });
    }
    let stdout = String::from_utf8_lossy(&output.stdout);
    let mut printers = Vec::new();
    for line in stdout.lines() {
        let trimmed = line.trim();
        if let Some((flag, name)) = trimmed.split_once('|') {
            let name = name.trim();
            if !name.is_empty() {
                printers.push(SystemPrinterInfo {
                    name: name.to_string(),
                    is_default: flag.trim() == "1",
                });
            }
        }
    }
    Ok(printers)
}

#[cfg(not(target_os = "windows"))]
pub fn list_system_printers() -> Result<Vec<SystemPrinterInfo>, String> {
    Ok(Vec::new())
}

pub struct WindowsSpoolerPrinter {
    pub printer_name: String,
}

impl WindowsSpoolerPrinter {
    pub fn new(printer_name: String) -> Self {
        Self { printer_name }
    }
}

impl PrinterPort for WindowsSpoolerPrinter {
    #[cfg(target_os = "windows")]
    fn send(&self, content: &str, paper_width_mm: i64) -> Result<(), String> {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        let printer = self.printer_name.trim();
        if printer.is_empty() {
            return Err("Chưa chọn máy in Windows.".to_string());
        }
        let temp_path =
            std::env::temp_dir().join(format!("brewpos-receipt-{}.txt", Uuid::new_v4()));
        std::fs::write(&temp_path, content.as_bytes())
            .map_err(|err| format!("Không thể tạo tệp tạm để in: {err}"))?;
        let font_size = if paper_width_mm == 58 { "8.0" } else { "9.5" };
        let script = r#"
param([string]$PrinterName, [string]$ReceiptPath, [float]$FontSize, [int]$PaperWidth)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Drawing
$lines = [System.IO.File]::ReadAllLines($ReceiptPath, [System.Text.Encoding]::UTF8)
$doc = New-Object System.Drawing.Printing.PrintDocument
$doc.DocumentName = 'BrewPOS Receipt'
$doc.PrinterSettings.PrinterName = $PrinterName
if (-not $doc.PrinterSettings.IsValid) {
  throw "BREWPOS_INVALID_PRINTER: $PrinterName"
}
if ($PaperWidth -eq 50) {
  $doc.DocumentName = 'BrewPOS Cup Label'
  # PrintDocument sizes are hundredths of an inch.
  $doc.DefaultPageSettings.PaperSize = New-Object System.Drawing.Printing.PaperSize('BrewPOS 50x30', 197, 118)
  $doc.DefaultPageSettings.Landscape = $false
  $doc.PrintController = New-Object System.Drawing.Printing.StandardPrintController
}
$script:lineIndex = 0
$font = New-Object System.Drawing.Font('Consolas', $FontSize)
$doc.add_PrintPage({
  param($sender, $e)
  if ($PaperWidth -eq 50) {
    $area = $e.PageSettings.PrintableArea
    $text = $lines -join [Environment]::NewLine
    $size = $e.Graphics.MeasureString($text, $font)
    $scale = [Math]::Min(1.0, [Math]::Min(($area.Width - 6) / $size.Width, ($area.Height - 6) / $size.Height))
    $e.Graphics.TranslateTransform(3, 3)
    $e.Graphics.ScaleTransform($scale, $scale)
    $e.Graphics.DrawString($text, $font, [System.Drawing.Brushes]::Black, 0, 0)
    $e.HasMorePages = $false
    return
  }
  $y = 8.0
  $x = 8.0
  $lineHeight = $font.GetHeight($e.Graphics) + 2.0
  $maxY = $e.PageBounds.Height - 16.0
  while ($script:lineIndex -lt $lines.Length) {
    if ($y + $lineHeight -gt $maxY -and $script:lineIndex -gt 0) {
      $e.HasMorePages = $true
      return
    }
    $e.Graphics.DrawString($lines[$script:lineIndex], $font, [System.Drawing.Brushes]::Black, $x, $y)
    $y += $lineHeight
    $script:lineIndex++
  }
  $e.HasMorePages = $false
})
$doc.Print()
$font.Dispose()
$doc.Dispose()
"#;
        let ps_path = std::env::temp_dir().join(format!("brewpos-print-{}.ps1", Uuid::new_v4()));
        // Write UTF-8 BOM so Windows PowerShell 5.1 always parses the script as UTF-8.
        let mut ps_bytes = Vec::with_capacity(3 + script.len());
        ps_bytes.extend_from_slice(&[0xEF, 0xBB, 0xBF]);
        ps_bytes.extend_from_slice(script.as_bytes());
        let write_ps = std::fs::write(&ps_path, &ps_bytes);
        if let Err(err) = write_ps {
            let _ = std::fs::remove_file(&temp_path);
            return Err(format!("Không thể chuẩn bị lệnh in: {err}"));
        }
        let output = std::process::Command::new("powershell")
            .args([
                "-NoProfile",
                "-NonInteractive",
                "-ExecutionPolicy",
                "Bypass",
                "-File",
                &ps_path.to_string_lossy(),
                "-PrinterName",
                printer,
                "-ReceiptPath",
                &temp_path.to_string_lossy(),
                "-FontSize",
                font_size,
                "-PaperWidth",
                &paper_width_mm.to_string(),
            ])
            .creation_flags(CREATE_NO_WINDOW)
            .output();
        let _ = std::fs::remove_file(&temp_path);
        let _ = std::fs::remove_file(&ps_path);
        let output =
            output.map_err(|err| format!("Không thể chạy tiến trình in Windows: {err}"))?;
        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
            if stderr.contains("BREWPOS_INVALID_PRINTER:") {
                return Err(format!(
                    "Máy in không hợp lệ hoặc chưa sẵn sàng: '{printer}'. Hãy chọn máy in khác trong Hàng đợi in bill."
                ));
            }
            let first_line = stderr
                .lines()
                .map(str::trim)
                .find(|line| !line.is_empty())
                .unwrap_or("");
            return Err(if first_line.is_empty() {
                "Gửi lệnh in thất bại. Hãy kiểm tra kết nối máy in Windows.".to_string()
            } else {
                format!("Không thể in hóa đơn trên máy in '{printer}': {first_line}")
            });
        }
        Ok(())
    }

    #[cfg(not(target_os = "windows"))]
    fn send(&self, _content: &str, _paper_width_mm: i64) -> Result<(), String> {
        Err("Bộ điều khiển in trực tiếp chỉ hỗ trợ Windows.".to_string())
    }
}

fn format_vnd(amount: i64) -> String {
    let reversed: Vec<char> = amount.to_string().chars().rev().collect();
    reversed
        .chunks(3)
        .map(|chunk| chunk.iter().collect::<String>())
        .collect::<Vec<_>>()
        .join(".")
        .chars()
        .rev()
        .collect()
}

fn wrap_receipt_line(line: &str, width: usize) -> Vec<String> {
    if line.chars().count() <= width {
        return vec![line.to_string()];
    }
    let mut result = Vec::new();
    let mut current = String::new();
    for word in line.split_whitespace() {
        if word.chars().count() > width {
            if !current.is_empty() {
                result.push(std::mem::take(&mut current));
            }
            for chunk in word.chars().collect::<Vec<_>>().chunks(width) {
                result.push(chunk.iter().collect());
            }
        } else if current.is_empty() {
            current.push_str(word);
        } else if current.chars().count() + 1 + word.chars().count() <= width {
            current.push(' ');
            current.push_str(word);
        } else {
            result.push(std::mem::take(&mut current));
            current.push_str(word);
        }
    }
    if !current.is_empty() {
        result.push(current);
    }
    result
}

fn load_print_job(conn: &Connection, id: &str) -> Result<Option<PrintJob>, StorageError> {
    conn.query_row(
        "SELECT print_job_id, order_id, payment_id, job_type, copy_number, paper_width_mm,
                status, attempt_count, last_error, requested_by FROM print_jobs WHERE print_job_id = ?1",
        [id],
        |row| Ok(PrintJob {
            print_job_id: row.get(0)?, order_id: row.get(1)?, payment_id: row.get(2)?,
            job_type: row.get(3)?, copy_number: row.get(4)?, paper_width_mm: row.get(5)?,
            status: row.get(6)?, attempt_count: row.get(7)?, last_error: row.get(8)?, requested_by: row.get(9)?,
        }),
    ).optional().map_err(|err| map_rusqlite_error(err, "Read print job"))
}

impl StorageManager {
    pub fn get_print_job(&self, id: &str) -> Result<Option<PrintJob>, StorageError> {
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        load_print_job(&conn, id)
    }

    pub fn auto_receipt_for_payment(
        &self,
        payment_id: &str,
    ) -> Result<Option<PrintJob>, StorageError> {
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let id: Option<String> = conn
            .query_row(
                "SELECT print_job_id FROM print_jobs WHERE payment_id = ?1 AND job_type = 'AUTO_RECEIPT'",
                [payment_id],
                |row| row.get(0),
            )
            .optional()
            .map_err(|err| map_rusqlite_error(err, "Find automatic receipt"))?;
        id.map(|id| load_print_job(&conn, &id))
            .transpose()
            .map(Option::flatten)
    }

    pub fn list_print_jobs(&self) -> Result<Vec<PrintJob>, StorageError> {
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let mut stmt = conn.prepare("SELECT print_job_id FROM print_jobs ORDER BY created_at DESC, rowid DESC LIMIT 100")
            .map_err(|err| map_rusqlite_error(err, "Prepare print queue"))?;
        let ids = stmt
            .query_map([], |row| row.get::<_, String>(0))
            .map_err(|err| map_rusqlite_error(err, "Read print queue"))?;
        let mut jobs = Vec::new();
        for id in ids {
            let id = id.map_err(|err| map_rusqlite_error(err, "Decode print queue"))?;
            if let Some(job) = load_print_job(&conn, &id)? {
                jobs.push(job);
            }
        }
        Ok(jobs)
    }

    pub fn request_receipt_reprint(
        &self,
        order_id: &str,
        actor_id: &str,
        paper_width_mm: i64,
        key: &str,
    ) -> Result<PrintJob, StorageError> {
        let order_id = order_id.trim();
        let actor_id = actor_id.trim();
        let key = key.trim();
        if order_id.is_empty()
            || actor_id.is_empty()
            || key.is_empty()
            || key.len() > 128
            || !matches!(paper_width_mm, 58 | 80)
        {
            return Err(StorageError::ValidationFailed(
                "Invalid reprint request".into(),
            ));
        }
        let mut conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|err| map_rusqlite_error(err, "Begin reprint request"))?;
        let prior_id: Option<String> = tx
            .query_row(
                "SELECT print_job_id FROM print_jobs WHERE idempotency_key = ?1",
                [key],
                |row| row.get(0),
            )
            .optional()
            .map_err(|err| map_rusqlite_error(err, "Find reprint key"))?;
        if let Some(prior_id) = prior_id {
            let prior = load_print_job(&tx, &prior_id)?
                .ok_or_else(|| StorageError::NotFound(prior_id.clone()))?;
            if prior.order_id == order_id
                && prior.job_type == "REPRINT"
                && prior.paper_width_mm == paper_width_mm
                && prior.requested_by == actor_id
            {
                return Ok(prior);
            }
            return Err(StorageError::ValidationFailed(
                "Reprint key has different payload".into(),
            ));
        }
        let payment_id: Option<String> = tx.query_row(
            "SELECT p.payment_id FROM confirmed_payments p JOIN orders o ON o.order_id = p.order_id WHERE o.order_id = ?1 AND o.status = 'PAID' AND p.status = 'CONFIRMED'",
            [order_id], |row| row.get(0),
        ).optional().map_err(|err| map_rusqlite_error(err, "Find paid order for reprint"))?;
        let payment_id = payment_id.ok_or_else(|| {
            StorageError::ValidationFailed("Only a confirmed paid order can be reprinted".into())
        })?;
        let copy_number: i64 = tx
            .query_row(
                "SELECT COALESCE(MAX(copy_number), 0) + 1 FROM print_jobs WHERE payment_id = ?1",
                [&payment_id],
                |row| row.get(0),
            )
            .map_err(|err| map_rusqlite_error(err, "Next receipt copy number"))?;
        let id = Uuid::new_v4().to_string();
        tx.execute("INSERT INTO print_jobs (print_job_id, order_id, payment_id, job_type, copy_number, paper_width_mm, idempotency_key, requested_by)
            VALUES (?1, ?2, ?3, 'REPRINT', ?4, ?5, ?6, ?7)",
            params![id, order_id, payment_id, copy_number, paper_width_mm, key, actor_id])
            .map_err(|err| map_rusqlite_error(err, "Queue receipt reprint"))?;
        tx.execute("INSERT INTO print_audit (audit_id, print_job_id, order_id, actor_id, action) VALUES (?1, ?2, ?3, ?4, 'REPRINT_REQUESTED')",
            params![Uuid::new_v4().to_string(), id, order_id, actor_id])
            .map_err(|err| map_rusqlite_error(err, "Audit receipt reprint"))?;
        tx.commit()
            .map_err(|err| map_rusqlite_error(err, "Commit receipt reprint"))?;
        load_print_job(&conn, &id)?.ok_or(StorageError::NotFound(id))
    }

    pub fn receipt_preview(&self, job_id: &str) -> Result<String, StorageError> {
        let job = self
            .get_print_job(job_id)?
            .ok_or_else(|| StorageError::NotFound(job_id.to_string()))?;
        let order = self
            .get_order_detail(&job.order_id)?
            .ok_or_else(|| StorageError::NotFound(job.order_id.clone()))?;
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let (method, tendered, change): (String, i64, i64) = conn.query_row(
            "SELECT method, tendered_vnd, change_vnd FROM confirmed_payments WHERE payment_id = ?1",
            [&job.payment_id], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        ).map_err(|err| map_rusqlite_error(err, "Read receipt payment"))?;
        let width = if job.paper_width_mm == 58 { 32 } else { 48 };
        let rule = "-".repeat(width);
        let mut lines = vec!["BREWPOS COFFEE".to_string(), "PHIẾU THANH TOÁN".to_string()];
        if job.job_type == "REPRINT" {
            lines.push("=== BẢN SAO ===".to_string());
        }
        lines.push(format!(
            "Mã đơn: {} · {}",
            order.order_day, order.display_code
        ));
        lines.push(rule.clone());
        for item in &order.lines {
            lines.push(format!(
                "{} × {}",
                item.quantity, item.product_name_snapshot
            ));
            if let Some(size) = &item.size_label_snapshot {
                lines.push(format!("  Size: {size}"));
            }
            for modifier in &item.modifiers {
                lines.push(format!(
                    "  + {} × {}",
                    modifier.quantity, modifier.name_snapshot
                ));
            }
            if !item.note.trim().is_empty() {
                lines.push(format!("  Ghi chú: {}", item.note.trim()));
            }
            lines.push(format!(
                "  Thành tiền: {} đ",
                format_vnd(item.line_total_vnd)
            ));
        }
        if !order.note.trim().is_empty() {
            lines.push(rule.clone());
            lines.push(format!("Ghi chú khách: {}", order.note.trim()));
        }
        lines.push(rule);
        lines.push(format!("Tạm tính: {} đ", format_vnd(order.subtotal_vnd)));
        if order.discount_vnd > 0 {
            lines.push(format!("Giảm giá: {} đ", format_vnd(order.discount_vnd)));
        }
        lines.push(format!("TỔNG CỘNG: {} đ", format_vnd(order.total_vnd)));
        lines.push(format!(
            "Phương thức: {}",
            if method == "CASH" {
                "Tiền mặt"
            } else {
                "Chuyển khoản"
            }
        ));
        if method == "CASH" {
            lines.push(format!("Khách đưa: {} đ", format_vnd(tendered)));
            lines.push(format!("Tiền thừa: {} đ", format_vnd(change)));
        }
        lines.push("ĐÃ THANH TOÁN".into());
        lines.push("Cảm ơn quý khách!".into());
        Ok(lines
            .iter()
            .flat_map(|line| wrap_receipt_line(line, width))
            .collect::<Vec<_>>()
            .join("\n"))
    }

    pub fn dispatch_print_job(
        &self,
        job_id: &str,
        printer: &impl PrinterPort,
    ) -> Result<PrintJob, StorageError> {
        let preview = self.receipt_preview(job_id)?;
        let width = {
            let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
            let changed = conn.execute("UPDATE print_jobs SET status = 'PRINTING', attempt_count = attempt_count + 1, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE print_job_id = ?1 AND status = 'PRINT_PENDING'", [job_id])
                .map_err(|err| map_rusqlite_error(err, "Claim print job"))?;
            if changed != 1 {
                return Err(StorageError::ValidationFailed(
                    "Print job is not pending".into(),
                ));
            }
            conn.query_row(
                "SELECT paper_width_mm FROM print_jobs WHERE print_job_id = ?1",
                [job_id],
                |row| row.get::<_, i64>(0),
            )
            .map_err(|err| map_rusqlite_error(err, "Read print width"))?
        };
        let send_result = printer.send(&preview, width);
        let mut conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let status = if send_result.is_ok() {
            "PRINTED"
        } else {
            "PRINT_FAILED"
        };
        let detail = send_result.err().unwrap_or_default();
        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|err| map_rusqlite_error(err, "Begin print dispatch result"))?;
        let changed = tx.execute("UPDATE print_jobs SET status = ?2, last_error = ?3, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE print_job_id = ?1 AND status = 'PRINTING'",
            params![job_id, status, detail])
            .map_err(|err| map_rusqlite_error(err, "Record print dispatch result"))?;
        if changed != 1 {
            return Err(StorageError::ValidationFailed(
                "Print job was changed during dispatch".into(),
            ));
        }
        let job = load_print_job(&tx, job_id)?
            .ok_or_else(|| StorageError::NotFound(job_id.to_string()))?;
        tx.execute("INSERT INTO print_audit (audit_id, print_job_id, order_id, actor_id, action, detail) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![Uuid::new_v4().to_string(), job_id, job.order_id, job.requested_by, if status == "PRINTED" { "DISPATCHED" } else { "DISPATCH_FAILED" }, detail])
            .map_err(|err| map_rusqlite_error(err, "Audit print result"))?;
        tx.commit()
            .map_err(|err| map_rusqlite_error(err, "Commit print dispatch result"))?;
        Ok(job)
    }

    pub fn recover_inflight_print_jobs(&self) -> Result<usize, StorageError> {
        let mut conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let tx = conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|err| map_rusqlite_error(err, "Begin print recovery"))?;
        let ids = {
            let mut stmt = tx
                .prepare("SELECT print_job_id, order_id FROM print_jobs WHERE status = 'PRINTING'")
                .map_err(|err| map_rusqlite_error(err, "Find in-flight prints"))?;
            let found = stmt
                .query_map([], |row| {
                    Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
                })
                .map_err(|err| map_rusqlite_error(err, "Read in-flight prints"))?
                .collect::<Result<Vec<_>, _>>()
                .map_err(|err| map_rusqlite_error(err, "Decode in-flight prints"))?;
            found
        };
        for (id, order_id) in &ids {
            tx.execute("UPDATE print_jobs SET status = 'PRINT_UNKNOWN', last_error = 'Application restarted during printing' WHERE print_job_id = ?1", [id])
                .map_err(|err| map_rusqlite_error(err, "Mark print outcome unknown"))?;
            tx.execute("INSERT INTO print_audit (audit_id, print_job_id, order_id, actor_id, action) VALUES (?1, ?2, ?3, 'SYSTEM', 'RECOVERED_UNKNOWN')",
                params![Uuid::new_v4().to_string(), id, order_id])
                .map_err(|err| map_rusqlite_error(err, "Audit print recovery"))?;
        }
        tx.commit()
            .map_err(|err| map_rusqlite_error(err, "Commit print recovery"))?;
        Ok(ids.len())
    }
}
