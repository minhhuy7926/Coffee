use super::{brewpos_documents_dir, pdf_export, AppStorageState};
use crate::storage::{
    list_system_printers, LabelPrintJob, StorageError, StorageManager, WindowsSpoolerPrinter,
};
use std::{
    path::{Path, PathBuf},
    sync::Arc,
    time::Duration,
};

const PDF: &str = "__brewpos_pdf__";

fn configured_printer(manager: &StorageManager) -> Result<String, StorageError> {
    Ok(manager
        .label_printer_name()?
        .unwrap_or_else(|| PDF.to_string()))
}

fn pdf_path(folder: &Path, job: &LabelPrintJob, suffix: &str) -> PathBuf {
    let code = pdf_export::safe_file_stem(&job.payload.order_code);
    folder.join(format!(
        "{code}-Ly{}-{}-{suffix}.pdf",
        job.payload.order_unit_index,
        pdf_export::safe_file_stem(&job.label_job_id)
    ))
}

pub(crate) fn send(
    manager: &StorageManager,
    folder: &Path,
    job: &LabelPrintJob,
) -> Result<(), StorageError> {
    let name = configured_printer(manager)?;
    if name == PDF {
        let path = pdf_path(folder, job, &(job.dispatch_attempt + 1).to_string());
        manager.dispatch_label(job, &pdf_export::PdfFilePrinter { out_path: path }, true)
    } else {
        manager.dispatch_label(job, &WindowsSpoolerPrinter::new(name), false)
    }
}

pub(super) fn start(manager: Arc<StorageManager>, folder: PathBuf) {
    std::thread::spawn(move || loop {
        let result = manager.next_pending_label().and_then(|id| {
            let Some(id) = id else { return Ok(false) };
            let job = manager.label_print_job(&id)?;
            if job.dispatch_status == "PENDING" {
                send(&manager, &folder, &job)?;
            }
            Ok(true)
        });
        match result {
            Ok(true) => continue,
            Ok(false) => (),
            Err(err) => eprintln!("[BrewPOS] Cup label dispatch: {err}"),
        }
        std::thread::sleep(Duration::from_secs(2));
    });
}

fn authorized(
    state: &AppStorageState,
    token: &str,
    role: &str,
) -> Result<Arc<StorageManager>, StorageError> {
    let manager = state
        .manager
        .clone()
        .ok_or_else(|| StorageError::QueryFailed("Lưu trữ chưa sẵn sàng.".into()))?;
    manager.require_role(token, role)?;
    Ok(manager)
}

#[tauri::command]
pub(super) fn label_output_setting(
    state: tauri::State<'_, AppStorageState>,
    session_token: String,
) -> Result<(String, bool), StorageError> {
    let manager = authorized(&state, &session_token, "STAFF")?;
    Ok((
        configured_printer(&manager)?,
        manager.require_role(&session_token, "ADMIN").is_ok(),
    ))
}

#[tauri::command]
pub(super) async fn set_label_output(
    state: tauri::State<'_, AppStorageState>,
    session_token: String,
    name: String,
) -> Result<(), StorageError> {
    let manager = authorized(&state, &session_token, "ADMIN")?;
    tauri::async_runtime::spawn_blocking(move || {
        if name != PDF {
            let printers = list_system_printers().map_err(StorageError::QueryFailed)?;
            let lower = name.to_lowercase();
            if !printers.iter().any(|p| p.name == name)
                || ["pdf", "onenote", "xps", "fax"]
                    .iter()
                    .any(|s| lower.contains(s))
            {
                return Err(StorageError::ValidationFailed(
                    "Chọn máy in tem đã cài trên Windows.".into(),
                ));
            }
        }
        manager.set_label_printer(&name)
    })
    .await
    .map_err(|e| StorageError::QueryFailed(e.to_string()))?
}

#[tauri::command]
pub(super) async fn reprint_cup_label(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppStorageState>,
    session_token: String,
    label_job_id: String,
    expected_attempt: i64,
) -> Result<(), StorageError> {
    let manager = authorized(&state, &session_token, "STAFF")?;
    let folder = brewpos_documents_dir(&app, "TemLy");
    tauri::async_runtime::spawn_blocking(move || {
        let job = manager.label_print_job(&label_job_id)?;
        if job.dispatch_attempt != expected_attempt || job.dispatch_status == "PENDING" {
            return Err(StorageError::ValidationFailed(
                "Tem đang chờ in hoặc đã thay đổi. Vui lòng làm mới.".into(),
            ));
        }
        send(&manager, &folder, &job)
    })
    .await
    .map_err(|e| StorageError::QueryFailed(e.to_string()))?
}

#[tauri::command]
pub(super) async fn export_cup_label_pdf(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppStorageState>,
    session_token: String,
    label_job_id: String,
) -> Result<String, StorageError> {
    let manager = authorized(&state, &session_token, "STAFF")?;
    let job = manager.label_print_job(&label_job_id)?;
    let path = pdf_path(
        &brewpos_documents_dir(&app, "TemLy"),
        &job,
        &uuid::Uuid::new_v4().to_string(),
    );
    tauri::async_runtime::spawn_blocking(move || {
        let html = pdf_export::receipt_text_to_html(&job.payload.print_text(), job.label_width_mm);
        pdf_export::html_to_pdf(&html, &path).map_err(StorageError::QueryFailed)?;
        pdf_export::open_with_default_app(&path);
        Ok(path.to_string_lossy().into_owned())
    })
    .await
    .map_err(|e| StorageError::QueryFailed(e.to_string()))?
}
