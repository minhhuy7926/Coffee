use super::error::{map_rusqlite_error, StorageError};
use super::printing::PrinterPort;
use super::repository::StorageManager;
use rusqlite::{params, OptionalExtension};

use super::labels::{LabelPrintJob, LabelSnapshotPayload};

impl LabelSnapshotPayload {
    pub fn print_text(&self) -> String {
        let mut lines = vec![
            format!(
                "{} · Ly {}/{}",
                self.order_code, self.order_unit_index, self.order_unit_total
            ),
            self.service_label.clone(),
            [
                Some(self.product_name_snapshot.as_str()),
                self.size_label_snapshot.as_deref(),
            ]
            .into_iter()
            .flatten()
            .collect::<Vec<_>>()
            .join(" "),
        ];
        lines.extend(
            self.sugar_label
                .iter()
                .chain(self.ice_label.iter())
                .cloned(),
        );
        lines.extend(self.toppings.iter().map(|t| format!("+ {t}")));
        if !self.note.trim().is_empty() {
            lines.push(format!("Ghi chú: {}", self.note));
        }
        lines.join("\n")
    }
}

impl StorageManager {
    pub fn label_printer_name(&self) -> Result<Option<String>, StorageError> {
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        conn.query_row(
            "SELECT meta_value FROM app_metadata WHERE meta_key='cup_label_printer'",
            [],
            |row| row.get(0),
        )
        .optional()
        .map_err(|e| map_rusqlite_error(e, "Read label printer"))
    }

    pub fn set_label_printer(&self, name: &str) -> Result<(), StorageError> {
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        conn.execute(
            "INSERT INTO app_metadata(meta_key,meta_value) VALUES ('cup_label_printer',?1)
            ON CONFLICT(meta_key) DO UPDATE SET meta_value=excluded.meta_value",
            [name],
        )
        .map_err(|e| map_rusqlite_error(e, "Set label printer"))?;
        Ok(())
    }

    pub fn next_pending_label(&self) -> Result<Option<String>, StorageError> {
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        conn.query_row("SELECT label_job_id FROM label_print_jobs WHERE dispatch_status='PENDING' ORDER BY rowid LIMIT 1",
            [], |row| row.get(0)).optional().map_err(|e| map_rusqlite_error(e,"Read pending label"))
    }

    pub fn recover_inflight_labels(&self) -> Result<(), StorageError> {
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        conn.execute("UPDATE label_print_jobs SET dispatch_status='UNKNOWN',
            last_error='Phiên in bị gián đoạn. Kiểm tra tem trước khi in lại.' WHERE dispatch_status='SENDING'", [])
            .map_err(|e| map_rusqlite_error(e,"Recover in-flight labels"))?;
        Ok(())
    }

    /// The attempt number prevents stale clicks or simultaneous workers from sending a second copy.
    pub fn dispatch_label(
        &self,
        job: &LabelPrintJob,
        printer: &dyn PrinterPort,
        pdf: bool,
    ) -> Result<(), StorageError> {
        let attempt = job.dispatch_attempt + 1;
        {
            let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
            let changed = conn.execute("UPDATE label_print_jobs SET dispatch_status='SENDING', dispatch_attempt=?2,
                last_error='', updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
                WHERE label_job_id=?1 AND dispatch_attempt=?3 AND dispatch_status=?4 AND dispatch_status!='SENDING'",
                params![job.label_job_id,attempt,job.dispatch_attempt,job.dispatch_status])
                .map_err(|e| map_rusqlite_error(e,"Claim cup label"))?;
            if changed != 1 {
                return Err(StorageError::ValidationFailed(
                    "Trạng thái tem đã thay đổi. Vui lòng làm mới.".into(),
                ));
            }
        }
        let outcome = printer.send(&job.payload.print_text(), job.label_width_mm);
        let status = match (pdf, outcome.is_ok()) {
            (true, true) => "PDF",
            (true, false) => "FAILED",
            (false, true) => "SPOOLED",
            (false, false) => "UNKNOWN",
        };
        let error = outcome.err().unwrap_or_default();
        let conn = self.conn.lock().map_err(|_| StorageError::LockPoisoned)?;
        let changed = conn
            .execute(
                "UPDATE label_print_jobs SET dispatch_status=?3,last_error=?4,
            updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
            WHERE label_job_id=?1 AND dispatch_attempt=?2 AND dispatch_status='SENDING'",
                params![job.label_job_id, attempt, status, error],
            )
            .map_err(|e| map_rusqlite_error(e, "Finish cup label"))?;
        if changed != 1 {
            return Err(StorageError::ValidationFailed(
                "Trạng thái tem đã thay đổi trong khi in.".into(),
            ));
        }
        Ok(())
    }
}
