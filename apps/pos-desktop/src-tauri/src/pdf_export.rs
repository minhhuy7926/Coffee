//! Save receipts and shift reports as PDF files while the shop has no printer.
//!
//! Uses the Microsoft Edge that ships with Windows in headless mode
//! (`--print-to-pdf`), so no extra dependency is bundled. The PDF is written to
//! `Documents\BrewPOS\...` and opened with the default PDF viewer.

use crate::storage::printing::PrinterPort;
use std::path::{Path, PathBuf};
use uuid::Uuid;

/// Locate msedge.exe in the standard install folders.
pub fn find_edge() -> Option<PathBuf> {
    let mut candidates: Vec<PathBuf> = Vec::new();
    for var in ["ProgramFiles(x86)", "ProgramFiles", "LOCALAPPDATA"] {
        if let Ok(base) = std::env::var(var) {
            candidates.push(Path::new(&base).join("Microsoft\\Edge\\Application\\msedge.exe"));
        }
    }
    candidates.into_iter().find(|p| p.is_file())
}

/// Keep only characters that are safe in a Windows file name.
pub fn safe_file_stem(raw: &str) -> String {
    let cleaned: String = raw
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                c
            } else {
                '-'
            }
        })
        .collect();
    let trimmed = cleaned.trim_matches('-');
    let stem: String = trimmed.chars().take(80).collect();
    if stem.is_empty() {
        "BrewPOS".to_string()
    } else {
        stem
    }
}

fn html_escape(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

/// Wrap the plain-text receipt in a page sized like the thermal roll.
pub fn receipt_text_to_html(content: &str, paper_width_mm: i64) -> String {
    if paper_width_mm == 50 {
        let lines = content.lines().count().max(1) as f64;
        let columns = content
            .lines()
            .map(|line| line.chars().count())
            .max()
            .unwrap_or(1)
            .max(1) as f64;
        let font_mm = 3.2_f64
            .min(47.0 / (columns * 0.62))
            .min(27.0 / (lines * 1.25));
        return format!(
            r#"<!doctype html><html lang="vi"><meta charset="utf-8"><style>
            @page{{size:50mm 30mm;margin:1mm}}body,pre{{margin:0}}
            pre{{font: {font_mm:.3}mm/1.25 Consolas,monospace;white-space:pre}}
            </style><pre>{}</pre></html>"#,
            html_escape(content)
        );
    }
    let width_mm: f64 = if paper_width_mm == 58 { 58.0 } else { 80.0 };
    let margin_mm = 4.0;
    let usable_mm = width_mm - margin_mm * 2.0;
    let lines: Vec<&str> = content.lines().collect();
    let longest = lines
        .iter()
        .map(|l| l.chars().count())
        .max()
        .unwrap_or(32)
        .max(24) as f64;
    // Monospace glyphs are ~0.55em wide; fit the longest line into the roll width.
    let font_mm = (usable_mm / (longest * 0.55)).min(3.4);
    let line_mm = font_mm * 1.55;
    let height_mm = (lines.len() as f64 * line_mm + margin_mm * 2.0 + 18.0).max(60.0);
    let body = lines
        .iter()
        .enumerate()
        .map(|(index, line)| {
            let class = if index == 0 {
                "brand"
            } else if index == 1 {
                "subtitle"
            } else if line.starts_with("TỔNG CỘNG:") {
                "total"
            } else if line.starts_with("Ghi chú") {
                "note"
            } else if line.starts_with("ĐÃ THANH TOÁN") {
                "paid"
            } else if line.chars().all(|ch| ch == '-') {
                "divider"
            } else {
                "line"
            };
            format!("<div class=\"{class}\">{}</div>", html_escape(line))
        })
        .collect::<String>();
    format!(
        "<!doctype html><html lang=\"vi\"><head><meta charset=\"utf-8\"><title>Hoá đơn</title>\
<style>@page{{size:{width_mm}mm {height_mm:.1}mm;margin:{margin_mm}mm}}\
html,body{{margin:0;padding:0}}\
body{{font-family:'Segoe UI',Arial,sans-serif;font-size:{font_mm:.2}mm;line-height:1.45;color:#111}}\
.line,.note{{white-space:pre-wrap;overflow-wrap:anywhere}}\
.brand{{font-size:1.35em;font-weight:800;text-align:center;letter-spacing:.04em}}\
.subtitle{{font-weight:700;text-align:center;margin-bottom:2mm}}\
.divider{{font-size:0;border-top:1px dashed #777;height:0;margin:2mm 0}}\
.total{{font-size:1.2em;font-weight:800;border-top:1px solid #111;border-bottom:1px solid #111;padding:1.5mm 0;margin:1.5mm 0}}\
.note{{font-weight:600;margin:1mm 0}}.paid{{font-weight:800;text-align:center;margin-top:2mm}}\
</style></head><body>{body}</body></html>",
    )
}

/// Render an HTML document to a PDF file with headless Edge.
pub fn html_to_pdf(html: &str, out_path: &Path) -> Result<(), String> {
    // A fresh profile prevents an existing Edge process from swallowing a new print request.
    static PDF_RENDER: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let _guard = PDF_RENDER.lock().unwrap_or_else(|err| err.into_inner());
    let edge = find_edge()
        .ok_or_else(|| "Không tìm thấy Microsoft Edge trên máy để tạo file PDF.".to_string())?;
    if let Some(dir) = out_path.parent() {
        std::fs::create_dir_all(dir)
            .map_err(|err| format!("Không tạo được thư mục lưu PDF: {err}"))?;
    }
    let work_dir = std::env::temp_dir().join("brewpos-pdf");
    std::fs::create_dir_all(&work_dir)
        .map_err(|err| format!("Không tạo được thư mục tạm: {err}"))?;
    let html_path = work_dir.join(format!("{}.html", Uuid::new_v4()));
    std::fs::write(&html_path, html.as_bytes())
        .map_err(|err| format!("Không ghi được tệp tạm: {err}"))?;
    let profile_dir = work_dir.join(format!("edge-profile-{}", Uuid::new_v4()));
    let url = format!("file:///{}", html_path.to_string_lossy().replace('\\', "/"));
    let mut cmd = std::process::Command::new(edge);
    cmd.arg("--headless=new")
        .arg("--disable-gpu")
        .arg("--no-first-run")
        .arg("--no-default-browser-check")
        .arg("--disable-extensions")
        .arg("--no-pdf-header-footer")
        .arg(format!("--user-data-dir={}", profile_dir.to_string_lossy()))
        .arg(format!("--print-to-pdf={}", out_path.to_string_lossy()))
        .arg(url);
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let _ = std::fs::remove_file(out_path);
    let output = cmd
        .output()
        .map_err(|err| format!("Không chạy được Edge để tạo PDF: {err}"))?;
    // On Windows msedge.exe can return before its headless child finishes writing the PDF.
    let complete = || {
        std::fs::read(out_path)
            .map(|bytes| {
                bytes.starts_with(b"%PDF-")
                    && bytes[bytes.len().saturating_sub(64)..]
                        .windows(5)
                        .any(|tail| tail == b"%%EOF")
            })
            .unwrap_or(false)
    };
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(15);
    let mut ok = complete();
    while !ok && std::time::Instant::now() < deadline {
        std::thread::sleep(std::time::Duration::from_millis(100));
        ok = complete();
    }
    let _ = std::fs::remove_file(&html_path);
    let _ = std::fs::remove_dir_all(&profile_dir);
    if !ok {
        let stderr = String::from_utf8_lossy(&output.stderr);
        let tail: String = stderr
            .lines()
            .last()
            .unwrap_or("")
            .chars()
            .take(200)
            .collect();
        return Err(format!("Tạo file PDF thất bại. {tail}").trim().to_string());
    }
    Ok(())
}

/// Open a file with its default Windows app (the PDF viewer).
pub fn open_with_default_app(path: &Path) {
    let _ = std::process::Command::new("explorer").arg(path).spawn();
}

/// Print port that saves the receipt as a PDF instead of sending it to a printer.
pub struct PdfFilePrinter {
    pub out_path: PathBuf,
}

impl PrinterPort for PdfFilePrinter {
    fn send(&self, content: &str, paper_width_mm: i64) -> Result<(), String> {
        html_to_pdf(
            &receipt_text_to_html(content, paper_width_mm),
            &self.out_path,
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn file_stem_is_sanitised() {
        assert_eq!(
            safe_file_stem("HoaDon ORD-0022/..\\x"),
            "HoaDon-ORD-0022----x"
        );
        assert_eq!(safe_file_stem("***"), "BrewPOS");
    }

    #[test]
    fn receipt_html_escapes_and_sizes_page() {
        let html = receipt_text_to_html("A <b>&\nTrà sữa  45.000 đ", 58);
        assert!(html.contains("A &lt;b&gt;&amp;"));
        assert!(html.contains("size:58mm"));
        assert!(html.contains("Trà sữa"));
    }

    #[test]
    fn cup_label_pdf_is_written_when_edge_is_available() {
        if find_edge().is_none() {
            return;
        }
        let folder = std::env::temp_dir().join(format!("brewpos-label-test-{}", Uuid::new_v4()));
        let path = folder.join("OR001-Ly1.pdf");
        let result = PdfFilePrinter {
            out_path: path.clone(),
        }
        .send("OR001 · Ly 1/1\nCà phê sữa", 50);
        assert!(result.is_ok(), "label PDF export failed: {result:?}");
        let bytes = std::fs::read(&path).expect("label PDF must exist");
        assert!(bytes.starts_with(b"%PDF-"));
        assert!(bytes.len() > 500);
        let _ = std::fs::remove_dir_all(folder);
    }
}
