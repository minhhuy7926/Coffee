pub mod autostart;
pub mod cloud_admin_tables;
mod cup_printing;
pub mod pdf_export;
pub mod storage;

use autostart::LaunchAtStartupStatus;
use serde::Serialize;
use std::sync::Arc;
use storage::loyalty::{
    LoyaltyCustomer, LoyaltyMemberCard, LoyaltyOrderSelection, LoyaltyRuleRefresh,
    LoyaltySyncStatus,
};
use storage::recipe_stock::RecipeConsumptionResult;
use storage::{
    fetch_demo_sheet_csv_bundle, list_system_printers, resolve_app_db_path, BackupEncryptionStatus,
    BackupEntrySummary, BackupHealth, BackupManifest, BootstrapAdminInput, CashShift,
    CashShiftHandover, CatalogProduct, CatalogSnapshot, CloseCashShiftInput, CloudSyncIndicator,
    CloudSyncNowOutcome, CloudSyncStatus, ConfigureCloudSyncInput, ConfigurePayosInput,
    ConfigureSepayInput, ConfirmCashPaymentInput, ConfirmCashPaymentResult, CreatePayosQrInput,
    CreateProductInput, CreateStaffInput, DeleteStaffInput, EncryptedBackupArtifact,
    EncryptedRestorePreview, HandoverCashShiftInput, IntegrityReport, LabelPrintJob, LoginInput,
    LoginResult, MenuCacheStatus, OpenCashShiftInput, OrderDetail, OrderStatus, OrderSummary,
    PayosConfigStatus, PayosConnectionTestResult, PayosQrPaymentLink, PrintJob,
    RawDemoSheetCsvBundle, RecordCashMovementInput, RefundPaymentInput, RefundPaymentResult,
    ReprintInput, ResetStaffPinInput, RestorePreview, SalesHistorySummary, SaveOrderInput,
    SaveOrderLineInput, SaveOrderModifierInput, SaveWorkspaceOpsInput, SepayConfigStatus,
    SepayConnectionTestResult, SetStaffActiveInput, ShiftOpeningContext, ShiftSummary,
    StaffAccountSummary, StorageConfig, StorageError, StorageManager, StoreSettingsRecord,
    SystemPrinterInfo, TableCacheStatus, UpdateProductInput, VerifyPayosQrInput,
    VerifyPayosQrResult, VerifySepayQrInput, VerifySepayQrResult, WindowsSpoolerPrinter,
    WorkspaceOpsSnapshot, DEMO_SHEET_URL, PAYOS_PAYMENT_REQUESTS_ENDPOINT,
    SEPAY_TRANSACTIONS_ENDPOINT, TEST_DB_PATH_ENV,
};
use tauri::{Emitter, Manager};

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct AppInfo {
    pub product_name: String,
    pub application_name: String,
    pub version: String,
    pub build_stage: String,
    pub host_os: String,
}

impl AppInfo {
    pub fn current() -> Self {
        Self {
            product_name: "BrewPOS".to_string(),
            application_name: "BrewPOS Terminal".to_string(),
            version: env!("CARGO_PKG_VERSION").to_string(),
            build_stage: "Development Build".to_string(),
            host_os: format!("{}-{}", std::env::consts::OS, std::env::consts::ARCH),
        }
    }
}

pub struct AppStorageState {
    pub manager: Option<Arc<StorageManager>>,
    pub init_error: Option<StorageError>,
}

const MENU_CACHE_UPDATED_EVENT: &str = "brewpos://menu-cache-updated";
const TABLES_CACHE_UPDATED_EVENT: &str = "brewpos://tables-cache-updated";

fn trigger_background_cloud_sync(manager: &Arc<StorageManager>, reason: &'static str) {
    let manager = Arc::clone(manager);
    tauri::async_runtime::spawn(async move {
        if let Err(error) = manager.run_cloud_sync_cycle(true).await {
            eprintln!("[BREWPOS_CLOUD_SYNC] background sync ({reason}) failed: {error}");
        }
    });
}

fn trigger_backup_after_shift_close(manager: &Arc<StorageManager>) {
    let manager = Arc::clone(manager);
    std::thread::spawn(move || match manager.run_backup_after_shift_close() {
        Ok(Some(_)) => {
            if let Err(error) = tauri::async_runtime::block_on(manager.run_cloud_backup_cycle()) {
                eprintln!("[BREWPOS_BACKUP] cloud upload after shift close failed: {error}");
            }
        }
        Ok(None) => {}
        Err(error) => eprintln!("[BREWPOS_BACKUP] after shift close failed: {error}"),
    });
}

fn trigger_background_menu_pull(
    app: &tauri::AppHandle,
    manager: &Arc<StorageManager>,
    reason: &'static str,
) {
    let app = app.clone();
    let manager = Arc::clone(manager);
    tauri::async_runtime::spawn(async move {
        match manager.run_menu_pull_cycle().await {
            Ok(Some(outcome)) => {
                let _ = app.emit(MENU_CACHE_UPDATED_EVENT, &outcome.status);
            }
            Ok(None) => {}
            Err(error) => {
                eprintln!("[BREWPOS_MENU_PULL] background pull ({reason}) failed: {error}");
            }
        }
    });
}

fn trigger_background_table_pull(
    app: &tauri::AppHandle,
    manager: &Arc<StorageManager>,
    reason: &'static str,
) {
    let app = app.clone();
    let manager = Arc::clone(manager);
    tauri::async_runtime::spawn(async move {
        match manager.run_table_pull_cycle().await {
            Ok(Some(outcome)) => {
                let _ = app.emit(TABLES_CACHE_UPDATED_EVENT, &outcome.status);
            }
            Ok(None) => {}
            Err(error) => {
                eprintln!("[BREWPOS_TABLE_PULL] background pull ({reason}) failed: {error}");
            }
        }
    });
}

#[derive(Debug, Clone, Serialize)]
pub struct StorageDiagnosticsResponse {
    pub available: bool,
    pub report: Option<IntegrityReport>,
    pub error: Option<StorageError>,
}

#[derive(Debug, Clone, Serialize)]
pub struct BackupHealthResponse {
    pub health: Option<BackupHealth>,
    pub error: Option<StorageError>,
}

#[derive(Debug, Clone, Serialize)]
pub struct BackupRunResponse {
    pub manifest: Option<BackupManifest>,
    pub error: Option<StorageError>,
}

#[derive(Debug, Clone, Serialize)]
pub struct RestorePreviewResponse {
    pub preview: Option<RestorePreview>,
    pub error: Option<StorageError>,
}

#[derive(Debug, Clone, Serialize)]
pub struct EncryptedBackupResponse {
    pub artifact: Option<EncryptedBackupArtifact>,
    pub error: Option<StorageError>,
}

#[derive(Debug, Clone, Serialize)]
pub struct EncryptedRestorePreviewResponse {
    pub preview: Option<EncryptedRestorePreview>,
    pub error: Option<StorageError>,
}

#[derive(Debug, Clone, Serialize)]
pub struct BackupEncryptionStatusResponse {
    pub status: Option<BackupEncryptionStatus>,
    pub error: Option<StorageError>,
}

#[derive(Debug, Clone, Serialize)]
pub struct BackupListResponse {
    pub backups: Vec<BackupEntrySummary>,
    pub error: Option<StorageError>,
}

#[derive(Debug, Clone, Serialize)]
pub struct PickPathResponse {
    pub cancelled: bool,
    pub path: Option<String>,
    pub error: Option<String>,
}

#[tauri::command]
fn get_backup_encryption_status(
    state: tauri::State<'_, AppStorageState>,
    session_token: String,
) -> BackupEncryptionStatusResponse {
    let result = state
        .manager
        .as_ref()
        .ok_or_else(|| {
            state
                .init_error
                .clone()
                .unwrap_or(StorageError::LockPoisoned)
        })
        .and_then(|manager| manager.backup_encryption_status(&session_token));
    match result {
        Ok(status) => BackupEncryptionStatusResponse {
            status: Some(status),
            error: None,
        },
        Err(error) => BackupEncryptionStatusResponse {
            status: None,
            error: Some(error),
        },
    }
}

#[tauri::command]
async fn arm_backup_encryption(
    state: tauri::State<'_, AppStorageState>,
    session_token: String,
    passphrase: String,
) -> Result<BackupEncryptionStatusResponse, ()> {
    let passphrase = zeroize::Zeroizing::new(passphrase);
    let manager = match state.manager.as_ref() {
        Some(manager) => Arc::clone(manager),
        None => {
            return Ok(BackupEncryptionStatusResponse {
                status: None,
                error: Some(
                    state
                        .init_error
                        .clone()
                        .unwrap_or(StorageError::LockPoisoned),
                ),
            });
        }
    };
    let result = manager.arm_backup_encryption(&session_token, &passphrase);
    if result.is_ok() {
        if let Err(error) = manager.run_cloud_backup_cycle().await {
            eprintln!("[BREWPOS_BACKUP] cloud upload after arm encryption failed: {error}");
        }
        return Ok(match manager.backup_encryption_status(&session_token) {
            Ok(status) => BackupEncryptionStatusResponse {
                status: Some(status),
                error: None,
            },
            Err(error) => BackupEncryptionStatusResponse {
                status: None,
                error: Some(error),
            },
        });
    }
    Ok(match result {
        Ok(status) => BackupEncryptionStatusResponse {
            status: Some(status),
            error: None,
        },
        Err(error) => BackupEncryptionStatusResponse {
            status: None,
            error: Some(error),
        },
    })
}

#[tauri::command]
fn disarm_backup_encryption(
    state: tauri::State<'_, AppStorageState>,
    session_token: String,
) -> BackupEncryptionStatusResponse {
    let result = state
        .manager
        .as_ref()
        .ok_or_else(|| {
            state
                .init_error
                .clone()
                .unwrap_or(StorageError::LockPoisoned)
        })
        .and_then(|manager| manager.disarm_backup_encryption(&session_token));
    match result {
        Ok(status) => BackupEncryptionStatusResponse {
            status: Some(status),
            error: None,
        },
        Err(error) => BackupEncryptionStatusResponse {
            status: None,
            error: Some(error),
        },
    }
}

#[tauri::command]
async fn export_encrypted_backup(
    state: tauri::State<'_, AppStorageState>,
    session_token: String,
    manifest_path: String,
    passphrase: String,
) -> Result<EncryptedBackupResponse, ()> {
    let passphrase = zeroize::Zeroizing::new(passphrase);
    let manager = match state.manager.as_ref() {
        Some(manager) => Arc::clone(manager),
        None => {
            return Ok(EncryptedBackupResponse {
                artifact: None,
                error: Some(
                    state
                        .init_error
                        .clone()
                        .unwrap_or(StorageError::LockPoisoned),
                ),
            });
        }
    };
    let result = manager.export_encrypted_backup(
        &session_token,
        std::path::Path::new(&manifest_path),
        &passphrase,
    );
    if result.is_ok() {
        if let Err(error) = manager.run_cloud_backup_cycle().await {
            eprintln!("[BREWPOS_BACKUP] cloud upload after export failed: {error}");
        }
    }
    Ok(match result {
        Ok(artifact) => EncryptedBackupResponse {
            artifact: Some(artifact),
            error: None,
        },
        Err(error) => EncryptedBackupResponse {
            artifact: None,
            error: Some(error),
        },
    })
}

#[tauri::command]
fn preview_encrypted_backup_restore(
    state: tauri::State<'_, AppStorageState>,
    session_token: String,
    encrypted_path: String,
    target_path: String,
    passphrase: String,
) -> EncryptedRestorePreviewResponse {
    let passphrase = zeroize::Zeroizing::new(passphrase);
    let result = state
        .manager
        .as_ref()
        .ok_or_else(|| {
            state
                .init_error
                .clone()
                .unwrap_or(StorageError::LockPoisoned)
        })
        .and_then(|manager| {
            manager.preview_encrypted_backup_restore(
                &session_token,
                std::path::Path::new(&encrypted_path),
                std::path::Path::new(&target_path),
                &passphrase,
            )
        });
    match result {
        Ok(preview) => EncryptedRestorePreviewResponse {
            preview: Some(preview),
            error: None,
        },
        Err(error) => EncryptedRestorePreviewResponse {
            preview: None,
            error: Some(error),
        },
    }
}

#[tauri::command]
fn restore_backup_preview(
    state: tauri::State<'_, AppStorageState>,
    session_token: String,
    manifest_path: String,
    target_path: String,
) -> RestorePreviewResponse {
    let result = state
        .manager
        .as_ref()
        .ok_or_else(|| {
            state
                .init_error
                .clone()
                .unwrap_or(StorageError::LockPoisoned)
        })
        .and_then(|manager| {
            manager.restore_backup_to_new_database(
                &session_token,
                std::path::Path::new(&manifest_path),
                std::path::Path::new(&target_path),
            )
        });
    match result {
        Ok(preview) => RestorePreviewResponse {
            preview: Some(preview),
            error: None,
        },
        Err(error) => RestorePreviewResponse {
            preview: None,
            error: Some(error),
        },
    }
}

#[tauri::command]
fn get_backup_health(
    state: tauri::State<'_, AppStorageState>,
    session_token: String,
) -> BackupHealthResponse {
    let result = state
        .manager
        .as_ref()
        .ok_or_else(|| {
            state
                .init_error
                .clone()
                .unwrap_or(StorageError::LockPoisoned)
        })
        .and_then(|manager| {
            manager.require_role(&session_token, "ADMIN")?;
            manager.backup_health()
        });
    match result {
        Ok(health) => BackupHealthResponse {
            health: Some(health),
            error: None,
        },
        Err(error) => BackupHealthResponse {
            health: None,
            error: Some(error),
        },
    }
}

#[tauri::command]
fn configure_backup_destination(
    state: tauri::State<'_, AppStorageState>,
    session_token: String,
    directory: String,
) -> BackupHealthResponse {
    let result = state
        .manager
        .as_ref()
        .ok_or_else(|| {
            state
                .init_error
                .clone()
                .unwrap_or(StorageError::LockPoisoned)
        })
        .and_then(|manager| {
            manager.configure_backup_destination(&session_token, std::path::Path::new(&directory))
        });
    match result {
        Ok(health) => BackupHealthResponse {
            health: Some(health),
            error: None,
        },
        Err(error) => BackupHealthResponse {
            health: None,
            error: Some(error),
        },
    }
}

#[tauri::command]
async fn run_backup_now(
    state: tauri::State<'_, AppStorageState>,
    session_token: String,
) -> Result<BackupRunResponse, ()> {
    let manager = match state.manager.as_ref() {
        Some(manager) => Arc::clone(manager),
        None => {
            return Ok(BackupRunResponse {
                manifest: None,
                error: Some(
                    state
                        .init_error
                        .clone()
                        .unwrap_or(StorageError::LockPoisoned),
                ),
            });
        }
    };
    let result = manager.run_backup_now(&session_token);
    if result.is_ok() {
        if let Err(error) = manager.run_cloud_backup_cycle().await {
            eprintln!("[BREWPOS_BACKUP] cloud upload after manual backup failed: {error}");
        }
    }
    Ok(match result {
        Ok(manifest) => BackupRunResponse {
            manifest: Some(manifest),
            error: None,
        },
        Err(error) => BackupRunResponse {
            manifest: None,
            error: Some(error),
        },
    })
}

#[tauri::command]
fn list_local_backups(
    state: tauri::State<'_, AppStorageState>,
    session_token: String,
) -> BackupListResponse {
    let result = state
        .manager
        .as_ref()
        .ok_or_else(|| {
            state
                .init_error
                .clone()
                .unwrap_or(StorageError::LockPoisoned)
        })
        .and_then(|manager| manager.list_local_backups(&session_token));
    match result {
        Ok(backups) => BackupListResponse {
            backups,
            error: None,
        },
        Err(error) => BackupListResponse {
            backups: Vec::new(),
            error: Some(error),
        },
    }
}

#[cfg(windows)]
fn escape_powershell_single_quoted(raw: &str) -> String {
    raw.replace('\'', "''")
}

#[cfg(windows)]
fn run_windows_sta_picker(script: &str) -> Result<Option<String>, String> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;

    let output = std::process::Command::new("powershell.exe")
        .args(["-NoProfile", "-NonInteractive", "-STA", "-Command", script])
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .map_err(|err| format!("Không thể mở hộp thoại chọn đường dẫn: {err}"))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(if stderr.is_empty() {
            "Không thể mở hộp thoại chọn đường dẫn.".to_string()
        } else {
            stderr
        });
    }

    let selected = String::from_utf8_lossy(&output.stdout).trim().to_string();
    if selected.is_empty() {
        Ok(None)
    } else {
        Ok(Some(selected))
    }
}

fn require_admin_session(
    state: &tauri::State<'_, AppStorageState>,
    session_token: &str,
) -> Result<(), String> {
    let manager = state
        .manager
        .as_ref()
        .ok_or_else(|| "Hệ thống lưu trữ chưa sẵn sàng.".to_string())?;
    manager
        .require_role(session_token, "ADMIN")
        .map(|_| ())
        .map_err(|err| err.to_string())
}

#[tauri::command]
async fn pick_backup_directory(
    state: tauri::State<'_, AppStorageState>,
    session_token: String,
    initial_dir: Option<String>,
) -> Result<PickPathResponse, ()> {
    if let Err(err) = require_admin_session(&state, &session_token) {
        return Ok(PickPathResponse {
            cancelled: false,
            path: None,
            error: Some(err),
        });
    }

    let picked = tauri::async_runtime::spawn_blocking(move || -> Result<Option<String>, String> {
        #[cfg(windows)]
        {
            let valid_initial = initial_dir
                .as_deref()
                .map(str::trim)
                .filter(|path| !path.is_empty() && std::path::Path::new(path).exists())
                .map(escape_powershell_single_quoted)
                .unwrap_or_default();
            let initial_stmt = if valid_initial.is_empty() {
                String::new()
            } else {
                format!("$d.SelectedPath = '{valid_initial}'; ")
            };
            let script = format!(
                "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; \
                 Add-Type -AssemblyName System.Windows.Forms; \
                 $d = New-Object System.Windows.Forms.FolderBrowserDialog; \
                 $d.Description = 'Chọn thư mục sao lưu BrewPOS trên ổ dự phòng'; \
                 $d.ShowNewFolderButton = $true; \
                 {initial_stmt}\
                 $owner = New-Object System.Windows.Forms.Form -Property @{{ TopMost = $true }}; \
                 if ($d.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK) {{ Write-Output $d.SelectedPath }} \
                 $owner.Dispose()"
            );
            run_windows_sta_picker(&script)
        }
        #[cfg(not(windows))]
        {
            let _ = initial_dir;
            Err("Chọn thư mục bằng hộp thoại hiện hỗ trợ trên Windows.".to_string())
        }
    })
    .await
    .map_err(|err| format!("Lỗi tác vụ hộp thoại: {err}"));

    match picked {
        Ok(Ok(Some(path))) => Ok(PickPathResponse {
            cancelled: false,
            path: Some(path),
            error: None,
        }),
        Ok(Ok(None)) => Ok(PickPathResponse {
            cancelled: true,
            path: None,
            error: None,
        }),
        Ok(Err(err)) | Err(err) => Ok(PickPathResponse {
            cancelled: false,
            path: None,
            error: Some(err),
        }),
    }
}

#[tauri::command]
async fn pick_backup_file(
    state: tauri::State<'_, AppStorageState>,
    session_token: String,
    filter_mode: Option<String>,
    initial_dir: Option<String>,
) -> Result<PickPathResponse, ()> {
    if let Err(err) = require_admin_session(&state, &session_token) {
        return Ok(PickPathResponse {
            cancelled: false,
            path: None,
            error: Some(err),
        });
    }

    let picked = tauri::async_runtime::spawn_blocking(move || -> Result<Option<String>, String> {
        #[cfg(windows)]
        {
            let mode = filter_mode.as_deref().unwrap_or("manifest");
            let valid_initial = initial_dir
                .as_deref()
                .map(str::trim)
                .filter(|path| !path.is_empty() && std::path::Path::new(path).exists())
                .map(escape_powershell_single_quoted)
                .unwrap_or_default();
            let initial_stmt = if valid_initial.is_empty() {
                String::new()
            } else {
                format!("$d.InitialDirectory = '{valid_initial}'; ")
            };
            let script = match mode {
                "save_sqlite" => format!(
                    "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; \
                     Add-Type -AssemblyName System.Windows.Forms; \
                     $d = New-Object System.Windows.Forms.SaveFileDialog; \
                     $d.Title = 'Chọn vị trí lưu tệp kiểm tra phục hồi SQLite'; \
                     $d.Filter = 'SQLite Database (*.sqlite)|*.sqlite|Tất cả tệp (*.*)|*.*'; \
                     $d.DefaultExt = 'sqlite'; \
                     $d.OverwritePrompt = $true; \
                     $d.FileName = 'restore-check.sqlite'; \
                     {initial_stmt}\
                     $owner = New-Object System.Windows.Forms.Form -Property @{{ TopMost = $true }}; \
                     if ($d.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK) {{ Write-Output $d.FileName }} \
                     $owner.Dispose()"
                ),
                "encrypted" => format!(
                    "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; \
                     Add-Type -AssemblyName System.Windows.Forms; \
                     $d = New-Object System.Windows.Forms.OpenFileDialog; \
                     $d.Title = 'Chọn tệp sao lưu mã hóa BrewPOS'; \
                     $d.Filter = 'Tệp mã hóa BrewPOS (*.sqlite.enc;*.brewpos-enc;*.enc)|*.sqlite.enc;*.brewpos-enc;*.enc|Tất cả tệp (*.*)|*.*'; \
                     {initial_stmt}\
                     $owner = New-Object System.Windows.Forms.Form -Property @{{ TopMost = $true }}; \
                     if ($d.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK) {{ Write-Output $d.FileName }} \
                     $owner.Dispose()"
                ),
                _ => format!(
                    "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; \
                     Add-Type -AssemblyName System.Windows.Forms; \
                     $d = New-Object System.Windows.Forms.OpenFileDialog; \
                     $d.Title = 'Chọn tệp thông tin bản sao BrewPOS (.json)'; \
                     $d.Filter = 'BrewPOS Manifest (*.json)|*.json|Tất cả tệp (*.*)|*.*'; \
                     {initial_stmt}\
                     $owner = New-Object System.Windows.Forms.Form -Property @{{ TopMost = $true }}; \
                     if ($d.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK) {{ Write-Output $d.FileName }} \
                     $owner.Dispose()"
                ),
            };
            run_windows_sta_picker(&script)
        }
        #[cfg(not(windows))]
        {
            let _ = (filter_mode, initial_dir);
            Err("Chọn tệp bằng hộp thoại hiện hỗ trợ trên Windows.".to_string())
        }
    })
    .await
    .map_err(|err| format!("Lỗi tác vụ hộp thoại: {err}"));

    match picked {
        Ok(Ok(Some(path))) => Ok(PickPathResponse {
            cancelled: false,
            path: Some(path),
            error: None,
        }),
        Ok(Ok(None)) => Ok(PickPathResponse {
            cancelled: true,
            path: None,
            error: None,
        }),
        Ok(Err(err)) | Err(err) => Ok(PickPathResponse {
            cancelled: false,
            path: None,
            error: Some(err),
        }),
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct CatalogSnapshotResponse {
    pub available: bool,
    pub snapshot: Option<CatalogSnapshot>,
    pub error: Option<StorageError>,
}

#[derive(Debug, Clone, Serialize)]
pub struct MenuCacheStatusResponse {
    pub available: bool,
    pub status: Option<MenuCacheStatus>,
    pub error: Option<StorageError>,
}

#[derive(Debug, Clone, Serialize)]
pub struct CatalogProductResponse {
    pub available: bool,
    pub product: Option<CatalogProduct>,
    pub error: Option<StorageError>,
}

#[derive(Debug, Clone, Serialize)]
pub struct SaveOrderResponse {
    pub available: bool,
    pub order: Option<OrderDetail>,
    pub error: Option<StorageError>,
}

#[derive(Debug, Clone, Serialize)]
pub struct UnpaidOrdersResponse {
    pub available: bool,
    pub orders: Vec<OrderSummary>,
    pub error: Option<StorageError>,
}

#[derive(Debug, Clone, Serialize)]
pub struct OrderDetailResponse {
    pub available: bool,
    pub order: Option<OrderDetail>,
    pub error: Option<StorageError>,
}

#[derive(Debug, Clone, Serialize)]
pub struct CancelUnpaidOrderResponse {
    pub available: bool,
    pub error: Option<StorageError>,
}

#[derive(Debug, Clone, Serialize)]
pub struct CashPaymentResponse {
    pub available: bool,
    pub payment: Option<ConfirmCashPaymentResult>,
    pub error: Option<StorageError>,
}

#[derive(Debug, Clone, Serialize)]
pub struct RefundPaymentResponse {
    pub available: bool,
    pub refund: Option<RefundPaymentResult>,
    pub error: Option<StorageError>,
}

#[derive(Debug, Clone, Serialize)]
pub struct CashShiftResponse {
    pub available: bool,
    pub shift: Option<CashShift>,
    pub error: Option<StorageError>,
}

#[derive(Debug, Clone, Serialize)]
pub struct CashShiftSummaryResponse {
    pub available: bool,
    pub summary: Option<ShiftSummary>,
    pub error: Option<StorageError>,
}

#[derive(Debug, Clone, Serialize)]
pub struct CashMovementResponse {
    pub available: bool,
    pub event_id: Option<String>,
    pub error: Option<StorageError>,
}

#[derive(Debug, Clone, Serialize)]
pub struct PrintJobsResponse {
    pub available: bool,
    pub jobs: Vec<PrintJob>,
    pub error: Option<StorageError>,
}

#[derive(Debug, Clone, Serialize)]
pub struct PrintJobResponse {
    pub available: bool,
    pub job: Option<PrintJob>,
    pub error: Option<StorageError>,
}

#[derive(Debug, Clone, Serialize)]
pub struct ReceiptPreviewResponse {
    pub available: bool,
    pub preview: Option<String>,
    pub error: Option<StorageError>,
}

#[derive(Debug, Clone, Serialize)]
pub struct TableCacheStatusResponse {
    pub available: bool,
    pub status: Option<TableCacheStatus>,
    pub error: Option<StorageError>,
}

#[derive(Debug, Clone, Serialize)]
pub struct LabelPrintJobsResponse {
    pub available: bool,
    pub jobs: Vec<LabelPrintJob>,
    pub error: Option<StorageError>,
}

#[derive(Debug, Clone, Serialize)]
pub struct LabelPrintJobResponse {
    pub available: bool,
    pub job: Option<LabelPrintJob>,
    pub error: Option<StorageError>,
}

#[tauri::command]
fn get_table_cache_status(
    state: tauri::State<'_, AppStorageState>,
    session_token: String,
) -> TableCacheStatusResponse {
    match &state.manager {
        Some(manager) => {
            if let Err(error) = manager.require_role(&session_token, "STAFF") {
                return TableCacheStatusResponse {
                    available: false,
                    status: None,
                    error: Some(error),
                };
            }
            match manager.table_cache_status() {
                Ok(status) => TableCacheStatusResponse {
                    available: true,
                    status: Some(status),
                    error: None,
                },
                Err(error) => TableCacheStatusResponse {
                    available: false,
                    status: None,
                    error: Some(error),
                },
            }
        }
        None => TableCacheStatusResponse {
            available: false,
            status: None,
            error: state.init_error.clone(),
        },
    }
}

#[tauri::command]
fn list_label_print_jobs(
    state: tauri::State<'_, AppStorageState>,
    session_token: String,
    limit: Option<usize>,
) -> LabelPrintJobsResponse {
    match &state.manager {
        Some(manager) => {
            if let Err(error) = manager.require_role(&session_token, "STAFF") {
                return LabelPrintJobsResponse {
                    available: false,
                    jobs: Vec::new(),
                    error: Some(error),
                };
            }
            match manager.list_label_print_jobs(limit.unwrap_or(100)) {
                Ok(jobs) => LabelPrintJobsResponse {
                    available: true,
                    jobs,
                    error: None,
                },
                Err(error) => LabelPrintJobsResponse {
                    available: false,
                    jobs: Vec::new(),
                    error: Some(error),
                },
            }
        }
        None => LabelPrintJobsResponse {
            available: false,
            jobs: Vec::new(),
            error: state.init_error.clone(),
        },
    }
}

#[tauri::command]
fn mark_label_job_previewed(
    state: tauri::State<'_, AppStorageState>,
    session_token: String,
    label_job_id: String,
) -> LabelPrintJobResponse {
    match &state.manager {
        Some(manager) => {
            if let Err(error) = manager.require_role(&session_token, "STAFF") {
                return LabelPrintJobResponse {
                    available: false,
                    job: None,
                    error: Some(error),
                };
            }
            match manager.mark_label_job_previewed(&label_job_id) {
                Ok(job) => LabelPrintJobResponse {
                    available: true,
                    job: Some(job),
                    error: None,
                },
                Err(error) => LabelPrintJobResponse {
                    available: false,
                    job: None,
                    error: Some(error),
                },
            }
        }
        None => LabelPrintJobResponse {
            available: false,
            job: None,
            error: state.init_error.clone(),
        },
    }
}

#[tauri::command]
fn list_print_jobs(
    state: tauri::State<'_, AppStorageState>,
    session_token: String,
) -> PrintJobsResponse {
    match &state.manager {
        Some(manager) => {
            if let Err(error) = manager.require_role(&session_token, "STAFF") {
                return PrintJobsResponse {
                    available: false,
                    jobs: Vec::new(),
                    error: Some(error),
                };
            }
            match manager.list_print_jobs() {
                Ok(jobs) => PrintJobsResponse {
                    available: true,
                    jobs,
                    error: None,
                },
                Err(error) => PrintJobsResponse {
                    available: false,
                    jobs: Vec::new(),
                    error: Some(error),
                },
            }
        }
        None => PrintJobsResponse {
            available: false,
            jobs: Vec::new(),
            error: state.init_error.clone(),
        },
    }
}

#[tauri::command]
fn get_receipt_preview(
    state: tauri::State<'_, AppStorageState>,
    session_token: String,
    job_id: String,
) -> ReceiptPreviewResponse {
    match &state.manager {
        Some(manager) => {
            if let Err(error) = manager.require_role(&session_token, "STAFF") {
                return ReceiptPreviewResponse {
                    available: false,
                    preview: None,
                    error: Some(error),
                };
            }
            match manager.receipt_preview(&job_id) {
                Ok(preview) => ReceiptPreviewResponse {
                    available: true,
                    preview: Some(preview),
                    error: None,
                },
                Err(error) => ReceiptPreviewResponse {
                    available: false,
                    preview: None,
                    error: Some(error),
                },
            }
        }
        None => ReceiptPreviewResponse {
            available: false,
            preview: None,
            error: state.init_error.clone(),
        },
    }
}

#[tauri::command]
fn request_receipt_reprint(
    state: tauri::State<'_, AppStorageState>,
    session_token: String,
    input: ReprintInput,
) -> PrintJobResponse {
    match &state.manager {
        Some(manager) => {
            let actor_id = match manager.require_role(&session_token, "STAFF") {
                Ok(id) => id,
                Err(error) => {
                    return PrintJobResponse {
                        available: false,
                        job: None,
                        error: Some(error),
                    }
                }
            };
            match manager.request_receipt_reprint(
                &input.order_id,
                &actor_id,
                input.paper_width_mm,
                &input.idempotency_key,
            ) {
                Ok(job) => PrintJobResponse {
                    available: true,
                    job: Some(job),
                    error: None,
                },
                Err(error) => PrintJobResponse {
                    available: false,
                    job: None,
                    error: Some(error),
                },
            }
        }
        None => PrintJobResponse {
            available: false,
            job: None,
            error: state.init_error.clone(),
        },
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct SystemPrintersResponse {
    pub available: bool,
    pub printers: Vec<SystemPrinterInfo>,
    pub error: Option<StorageError>,
}

#[tauri::command]
fn list_windows_printers(
    state: tauri::State<'_, AppStorageState>,
    session_token: String,
) -> SystemPrintersResponse {
    match &state.manager {
        Some(manager) => {
            if let Err(error) = manager.require_role(&session_token, "STAFF") {
                return SystemPrintersResponse {
                    available: false,
                    printers: vec![],
                    error: Some(error),
                };
            }
            match list_system_printers() {
                Ok(printers) => SystemPrintersResponse {
                    available: true,
                    printers,
                    error: None,
                },
                Err(detail) => SystemPrintersResponse {
                    available: false,
                    printers: vec![],
                    error: Some(StorageError::QueryFailed(detail)),
                },
            }
        }
        None => SystemPrintersResponse {
            available: false,
            printers: vec![],
            error: state.init_error.clone(),
        },
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct PdfExportResponse {
    pub ok: bool,
    pub pdf_path: Option<String>,
    pub job: Option<storage::printing::PrintJob>,
    pub error: Option<String>,
}

impl PdfExportResponse {
    fn fail(message: impl Into<String>) -> Self {
        Self {
            ok: false,
            pdf_path: None,
            job: None,
            error: Some(message.into()),
        }
    }
}

fn brewpos_documents_dir(app: &tauri::AppHandle, sub: &str) -> std::path::PathBuf {
    let base = app
        .path()
        .document_dir()
        .unwrap_or_else(|_| std::env::temp_dir());
    base.join("BrewPOS").join(sub)
}

fn pdf_timestamp() -> String {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs().to_string())
        .unwrap_or_default()
}

/// Save a receipt as PDF (no printer yet). A pending job is dispatched through the
/// normal print-job flow so it leaves the queue and is audited; any other job is
/// only rendered to a file.
#[tauri::command]
async fn export_receipt_pdf(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppStorageState>,
    session_token: String,
    job_id: String,
) -> Result<PdfExportResponse, String> {
    let Some(manager) = state.manager.clone() else {
        return Ok(PdfExportResponse::fail("Lưu trữ trên máy chưa sẵn sàng."));
    };
    if let Err(error) = manager.require_role(&session_token, "STAFF") {
        return Ok(PdfExportResponse::fail(error.to_string()));
    }
    let job = match manager.get_print_job(&job_id) {
        Ok(Some(job)) => job,
        Ok(None) => return Ok(PdfExportResponse::fail("Không tìm thấy bill cần in.")),
        Err(error) => return Ok(PdfExportResponse::fail(error.to_string())),
    };
    let code = manager
        .get_order_detail(&job.order_id)
        .ok()
        .flatten()
        .map(|o| o.order_code)
        .unwrap_or_else(|| job.order_id.chars().take(8).collect());
    let stem = pdf_export::safe_file_stem(&format!(
        "HoaDon-{code}-{}-{}",
        job.copy_number,
        pdf_timestamp()
    ));
    let out_path = brewpos_documents_dir(&app, "HoaDon").join(format!("{stem}.pdf"));
    let result = tauri::async_runtime::spawn_blocking(move || {
        if job.status == "PRINT_PENDING" {
            let printer = pdf_export::PdfFilePrinter {
                out_path: out_path.clone(),
            };
            match manager.dispatch_print_job(&job.print_job_id, &printer) {
                Ok(done) if done.status == "PRINTED" => (Some(done), Ok(out_path)),
                Ok(done) => {
                    let msg = if done.last_error.is_empty() {
                        "Tạo file PDF thất bại.".to_string()
                    } else {
                        done.last_error.clone()
                    };
                    (Some(done), Err(msg))
                }
                Err(error) => (None, Err(error.to_string())),
            }
        } else {
            let text = match manager.receipt_preview(&job.print_job_id) {
                Ok(text) => text,
                Err(error) => return (Some(job), Err(error.to_string())),
            };
            let html = pdf_export::receipt_text_to_html(&text, job.paper_width_mm);
            match pdf_export::html_to_pdf(&html, &out_path) {
                Ok(()) => (Some(job), Ok(out_path)),
                Err(msg) => (Some(job), Err(msg)),
            }
        }
    })
    .await
    .map_err(|err| err.to_string())?;
    Ok(match result {
        (job, Ok(path)) => {
            pdf_export::open_with_default_app(&path);
            PdfExportResponse {
                ok: true,
                pdf_path: Some(path.to_string_lossy().into_owned()),
                job,
                error: None,
            }
        }
        (job, Err(msg)) => PdfExportResponse {
            ok: false,
            pdf_path: None,
            job,
            error: Some(msg),
        },
    })
}

/// Save a document the POS screen built (e.g. the A4 shift report) as PDF.
#[tauri::command]
async fn export_document_pdf(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppStorageState>,
    session_token: String,
    kind: String,
    file_stem: String,
    html: String,
) -> Result<PdfExportResponse, String> {
    let Some(manager) = state.manager.clone() else {
        return Ok(PdfExportResponse::fail("Lưu trữ trên máy chưa sẵn sàng."));
    };
    if let Err(error) = manager.require_role(&session_token, "STAFF") {
        return Ok(PdfExportResponse::fail(error.to_string()));
    }
    let folder = match kind.as_str() {
        "shift-report" => "BienBanCa",
        _ => return Ok(PdfExportResponse::fail("Loại tài liệu không hợp lệ.")),
    };
    if html.len() > 2_000_000 {
        return Ok(PdfExportResponse::fail("Tài liệu quá lớn."));
    }
    let stem = pdf_export::safe_file_stem(&format!("{file_stem}-{}", pdf_timestamp()));
    let out_path = brewpos_documents_dir(&app, folder).join(format!("{stem}.pdf"));
    let target = out_path.clone();
    let result =
        tauri::async_runtime::spawn_blocking(move || pdf_export::html_to_pdf(&html, &target))
            .await
            .map_err(|err| err.to_string())?;
    Ok(match result {
        Ok(()) => {
            pdf_export::open_with_default_app(&out_path);
            PdfExportResponse {
                ok: true,
                pdf_path: Some(out_path.to_string_lossy().into_owned()),
                job: None,
                error: None,
            }
        }
        Err(msg) => PdfExportResponse::fail(msg),
    })
}

#[derive(Debug, Clone, Serialize)]
pub struct ShiftReviewResponse {
    pub available: bool,
    pub shift: Option<CashShift>,
    pub error: Option<StorageError>,
}

#[tauri::command]
fn approve_shift_review(
    state: tauri::State<'_, AppStorageState>,
    session_token: String,
    shift_id: String,
) -> ShiftReviewResponse {
    match &state.manager {
        Some(manager) => match manager.approve_shift_review(&session_token, &shift_id) {
            Ok(shift) => ShiftReviewResponse {
                available: true,
                shift: Some(shift),
                error: None,
            },
            Err(error) => ShiftReviewResponse {
                available: false,
                shift: None,
                error: Some(error),
            },
        },
        None => ShiftReviewResponse {
            available: false,
            shift: None,
            error: state.init_error.clone(),
        },
    }
}

#[tauri::command]
fn dispatch_print_job_to_printer(
    state: tauri::State<'_, AppStorageState>,
    session_token: String,
    job_id: String,
    printer_name: String,
) -> PrintJobResponse {
    match &state.manager {
        Some(manager) => {
            if let Err(error) = manager.require_role(&session_token, "STAFF") {
                return PrintJobResponse {
                    available: false,
                    job: None,
                    error: Some(error),
                };
            }
            let printer = WindowsSpoolerPrinter::new(printer_name);
            match manager.dispatch_print_job(&job_id, &printer) {
                Ok(job) => PrintJobResponse {
                    available: true,
                    job: Some(job),
                    error: None,
                },
                Err(error) => PrintJobResponse {
                    available: false,
                    job: None,
                    error: Some(error),
                },
            }
        }
        None => PrintJobResponse {
            available: false,
            job: None,
            error: state.init_error.clone(),
        },
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct AuthResponse {
    pub available: bool,
    pub needs_bootstrap: Option<bool>,
    pub session: Option<LoginResult>,
    pub error: Option<StorageError>,
}

#[tauri::command]
fn auth_status(state: tauri::State<'_, AppStorageState>) -> AuthResponse {
    match &state.manager {
        Some(manager) => match manager.needs_admin_bootstrap() {
            Ok(needs_bootstrap) => AuthResponse {
                available: true,
                needs_bootstrap: Some(needs_bootstrap),
                session: None,
                error: None,
            },
            Err(error) => AuthResponse {
                available: false,
                needs_bootstrap: None,
                session: None,
                error: Some(error),
            },
        },
        None => AuthResponse {
            available: false,
            needs_bootstrap: None,
            session: None,
            error: state.init_error.clone(),
        },
    }
}

#[tauri::command]
fn bootstrap_admin(
    state: tauri::State<'_, AppStorageState>,
    input: BootstrapAdminInput,
) -> AuthResponse {
    match &state.manager {
        Some(manager) => match manager.bootstrap_admin(input) {
            Ok(()) => AuthResponse {
                available: true,
                needs_bootstrap: Some(false),
                session: None,
                error: None,
            },
            Err(error) => AuthResponse {
                available: false,
                needs_bootstrap: None,
                session: None,
                error: Some(error),
            },
        },
        None => AuthResponse {
            available: false,
            needs_bootstrap: None,
            session: None,
            error: state.init_error.clone(),
        },
    }
}

#[tauri::command]
fn login_staff(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppStorageState>,
    input: LoginInput,
) -> AuthResponse {
    match &state.manager {
        Some(manager) => match manager.login_staff(input) {
            Ok(session) => {
                trigger_background_menu_pull(&app, manager, "login_staff");
                trigger_background_table_pull(&app, manager, "login_staff");
                AuthResponse {
                    available: true,
                    needs_bootstrap: Some(false),
                    session: Some(session),
                    error: None,
                }
            }
            Err(error) => AuthResponse {
                available: false,
                needs_bootstrap: None,
                session: None,
                error: Some(error),
            },
        },
        None => AuthResponse {
            available: false,
            needs_bootstrap: None,
            session: None,
            error: state.init_error.clone(),
        },
    }
}

#[tauri::command]
fn logout_staff(state: tauri::State<'_, AppStorageState>, session_token: String) -> AuthResponse {
    match &state.manager {
        Some(manager) => match manager.logout_staff(&session_token) {
            Ok(()) => AuthResponse {
                available: true,
                needs_bootstrap: None,
                session: None,
                error: None,
            },
            Err(error) => AuthResponse {
                available: false,
                needs_bootstrap: None,
                session: None,
                error: Some(error),
            },
        },
        None => AuthResponse {
            available: false,
            needs_bootstrap: None,
            session: None,
            error: state.init_error.clone(),
        },
    }
}

#[tauri::command]
fn create_staff_account(
    state: tauri::State<'_, AppStorageState>,
    session_token: String,
    input: CreateStaffInput,
) -> AuthResponse {
    match &state.manager {
        Some(manager) => match manager.create_staff_account(&session_token, input) {
            Ok(()) => AuthResponse {
                available: true,
                needs_bootstrap: None,
                session: None,
                error: None,
            },
            Err(error) => AuthResponse {
                available: false,
                needs_bootstrap: None,
                session: None,
                error: Some(error),
            },
        },
        None => AuthResponse {
            available: false,
            needs_bootstrap: None,
            session: None,
            error: state.init_error.clone(),
        },
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct StaffAccountsListResponse {
    pub available: bool,
    pub accounts: Vec<StaffAccountSummary>,
    pub error: Option<StorageError>,
}

#[tauri::command]
fn list_login_accounts(state: tauri::State<'_, AppStorageState>) -> StaffAccountsListResponse {
    match &state.manager {
        Some(manager) => match manager.list_login_accounts() {
            Ok(accounts) => StaffAccountsListResponse {
                available: true,
                accounts,
                error: None,
            },
            Err(error) => StaffAccountsListResponse {
                available: false,
                accounts: vec![],
                error: Some(error),
            },
        },
        None => StaffAccountsListResponse {
            available: false,
            accounts: vec![],
            error: state.init_error.clone(),
        },
    }
}

#[tauri::command]
fn list_staff_accounts(
    state: tauri::State<'_, AppStorageState>,
    session_token: String,
) -> StaffAccountsListResponse {
    match &state.manager {
        Some(manager) => match manager.list_staff_accounts(&session_token) {
            Ok(accounts) => StaffAccountsListResponse {
                available: true,
                accounts,
                error: None,
            },
            Err(error) => StaffAccountsListResponse {
                available: false,
                accounts: vec![],
                error: Some(error),
            },
        },
        None => StaffAccountsListResponse {
            available: false,
            accounts: vec![],
            error: state.init_error.clone(),
        },
    }
}

#[tauri::command]
fn reset_staff_pin(
    state: tauri::State<'_, AppStorageState>,
    session_token: String,
    input: ResetStaffPinInput,
) -> AuthResponse {
    match &state.manager {
        Some(manager) => match manager.reset_staff_pin(&session_token, input) {
            Ok(()) => AuthResponse {
                available: true,
                needs_bootstrap: None,
                session: None,
                error: None,
            },
            Err(error) => AuthResponse {
                available: false,
                needs_bootstrap: None,
                session: None,
                error: Some(error),
            },
        },
        None => AuthResponse {
            available: false,
            needs_bootstrap: None,
            session: None,
            error: state.init_error.clone(),
        },
    }
}

#[tauri::command]
fn set_staff_active(
    state: tauri::State<'_, AppStorageState>,
    session_token: String,
    input: SetStaffActiveInput,
) -> AuthResponse {
    match &state.manager {
        Some(manager) => match manager.set_staff_active(&session_token, input) {
            Ok(()) => AuthResponse {
                available: true,
                needs_bootstrap: None,
                session: None,
                error: None,
            },
            Err(error) => AuthResponse {
                available: false,
                needs_bootstrap: None,
                session: None,
                error: Some(error),
            },
        },
        None => AuthResponse {
            available: false,
            needs_bootstrap: None,
            session: None,
            error: state.init_error.clone(),
        },
    }
}

#[tauri::command]
fn delete_staff_account(
    state: tauri::State<'_, AppStorageState>,
    session_token: String,
    input: DeleteStaffInput,
) -> AuthResponse {
    match &state.manager {
        Some(manager) => match manager.delete_staff_account(&session_token, input) {
            Ok(()) => AuthResponse {
                available: true,
                needs_bootstrap: None,
                session: None,
                error: None,
            },
            Err(error) => AuthResponse {
                available: false,
                needs_bootstrap: None,
                session: None,
                error: Some(error),
            },
        },
        None => AuthResponse {
            available: false,
            needs_bootstrap: None,
            session: None,
            error: state.init_error.clone(),
        },
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct ShiftOpeningContextResponse {
    pub available: bool,
    pub context: Option<ShiftOpeningContext>,
    pub error: Option<StorageError>,
}

#[derive(Debug, Clone, Serialize)]
pub struct ShiftHandoverResponse {
    pub available: bool,
    pub handover: Option<CashShiftHandover>,
    pub error: Option<StorageError>,
}

#[tauri::command]
fn get_shift_opening_context(
    state: tauri::State<'_, AppStorageState>,
    session_token: String,
) -> ShiftOpeningContextResponse {
    match &state.manager {
        Some(manager) => match manager.get_shift_opening_context(&session_token) {
            Ok(context) => ShiftOpeningContextResponse {
                available: true,
                context: Some(context),
                error: None,
            },
            Err(error) => ShiftOpeningContextResponse {
                available: false,
                context: None,
                error: Some(error),
            },
        },
        None => ShiftOpeningContextResponse {
            available: false,
            context: None,
            error: state.init_error.clone(),
        },
    }
}

#[tauri::command]
fn open_cash_shift(
    state: tauri::State<'_, AppStorageState>,
    session_token: String,
    input: OpenCashShiftInput,
) -> CashShiftResponse {
    match &state.manager {
        Some(manager) => match manager.open_cash_shift_for_session(&session_token, input) {
            Ok(shift) => {
                trigger_background_cloud_sync(manager, "open_cash_shift");
                CashShiftResponse {
                    available: true,
                    shift: Some(shift),
                    error: None,
                }
            }
            Err(error) => CashShiftResponse {
                available: false,
                shift: None,
                error: Some(error),
            },
        },
        None => CashShiftResponse {
            available: false,
            shift: None,
            error: state.init_error.clone(),
        },
    }
}

#[tauri::command]
fn handover_cash_shift(
    state: tauri::State<'_, AppStorageState>,
    session_token: String,
    input: HandoverCashShiftInput,
) -> ShiftHandoverResponse {
    match &state.manager {
        Some(manager) => match manager.handover_cash_shift_for_session(&session_token, input) {
            Ok(handover) => {
                trigger_background_cloud_sync(manager, "handover_cash_shift");
                ShiftHandoverResponse {
                    available: true,
                    handover: Some(handover),
                    error: None,
                }
            }
            Err(error) => ShiftHandoverResponse {
                available: false,
                handover: None,
                error: Some(error),
            },
        },
        None => ShiftHandoverResponse {
            available: false,
            handover: None,
            error: state.init_error.clone(),
        },
    }
}

#[tauri::command]
fn get_open_cash_shift(
    state: tauri::State<'_, AppStorageState>,
    session_token: String,
) -> CashShiftSummaryResponse {
    if let Some(manager) = &state.manager {
        if let Err(error) = manager.require_role(&session_token, "STAFF") {
            return CashShiftSummaryResponse {
                available: false,
                summary: None,
                error: Some(error),
            };
        }
    }
    match &state.manager {
        Some(manager) => match manager.get_open_cash_shift() {
            Ok(summary) => CashShiftSummaryResponse {
                available: true,
                summary,
                error: None,
            },
            Err(error) => CashShiftSummaryResponse {
                available: false,
                summary: None,
                error: Some(error),
            },
        },
        None => CashShiftSummaryResponse {
            available: false,
            summary: None,
            error: state.init_error.clone(),
        },
    }
}

#[tauri::command]
fn record_cash_movement(
    state: tauri::State<'_, AppStorageState>,
    session_token: String,
    mut input: RecordCashMovementInput,
) -> CashMovementResponse {
    if let Some(manager) = &state.manager {
        match manager.require_role(&session_token, "ADMIN") {
            Ok(staff_id) => input.actor_id = staff_id,
            Err(error) => {
                return CashMovementResponse {
                    available: false,
                    event_id: None,
                    error: Some(error),
                }
            }
        }
    }
    match &state.manager {
        Some(manager) => match manager.record_cash_movement(input) {
            Ok(event_id) => {
                trigger_background_cloud_sync(manager, "record_cash_movement");
                CashMovementResponse {
                    available: true,
                    event_id: Some(event_id),
                    error: None,
                }
            }
            Err(error) => CashMovementResponse {
                available: false,
                event_id: None,
                error: Some(error),
            },
        },
        None => CashMovementResponse {
            available: false,
            event_id: None,
            error: state.init_error.clone(),
        },
    }
}

#[tauri::command]
fn close_cash_shift(
    state: tauri::State<'_, AppStorageState>,
    session_token: String,
    input: CloseCashShiftInput,
) -> CashShiftResponse {
    match &state.manager {
        Some(manager) => match manager.close_cash_shift_for_session(&session_token, input) {
            Ok(shift) => {
                trigger_background_cloud_sync(manager, "close_cash_shift");
                trigger_backup_after_shift_close(manager);
                CashShiftResponse {
                    available: true,
                    shift: Some(shift),
                    error: None,
                }
            }
            Err(error) => CashShiftResponse {
                available: false,
                shift: None,
                error: Some(error),
            },
        },
        None => CashShiftResponse {
            available: false,
            shift: None,
            error: state.init_error.clone(),
        },
    }
}

#[tauri::command]
fn confirm_cash_payment(
    state: tauri::State<'_, AppStorageState>,
    session_token: String,
    input: ConfirmCashPaymentInput,
) -> CashPaymentResponse {
    if let Some(manager) = &state.manager {
        if let Err(error) = manager.require_role(&session_token, "STAFF") {
            return CashPaymentResponse {
                available: false,
                payment: None,
                error: Some(error),
            };
        }
    }
    match &state.manager {
        Some(manager) => match manager.confirm_cash_payment(input) {
            Ok(payment) => {
                trigger_background_cloud_sync(manager, "confirm_cash_payment");
                CashPaymentResponse {
                    available: true,
                    payment: Some(payment),
                    error: None,
                }
            }
            Err(error) => CashPaymentResponse {
                available: false,
                payment: None,
                error: Some(error),
            },
        },
        None => CashPaymentResponse {
            available: false,
            payment: None,
            error: state.init_error.clone(),
        },
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct SepayStatusResponse {
    pub available: bool,
    pub status: Option<SepayConfigStatus>,
    pub error: Option<StorageError>,
}

#[derive(Debug, Clone, Serialize)]
pub struct SepayConnectionTestResponse {
    pub available: bool,
    pub result: Option<SepayConnectionTestResult>,
    pub error: Option<StorageError>,
}

#[derive(Debug, Clone, Serialize)]
pub struct VerifySepayQrResponse {
    pub available: bool,
    pub verification: Option<VerifySepayQrResult>,
    pub error: Option<StorageError>,
}

#[tauri::command]
fn get_sepay_status(
    state: tauri::State<'_, AppStorageState>,
    session_token: String,
) -> SepayStatusResponse {
    match &state.manager {
        Some(manager) => match manager.get_sepay_status(&session_token) {
            Ok(status) => SepayStatusResponse {
                available: true,
                status: Some(status),
                error: None,
            },
            Err(error) => SepayStatusResponse {
                available: false,
                status: None,
                error: Some(error),
            },
        },
        None => SepayStatusResponse {
            available: false,
            status: None,
            error: state.init_error.clone(),
        },
    }
}

#[tauri::command]
fn configure_sepay(
    state: tauri::State<'_, AppStorageState>,
    session_token: String,
    input: ConfigureSepayInput,
) -> SepayStatusResponse {
    match &state.manager {
        Some(manager) => match manager.configure_sepay(&session_token, input) {
            Ok(status) => SepayStatusResponse {
                available: true,
                status: Some(status),
                error: None,
            },
            Err(error) => SepayStatusResponse {
                available: false,
                status: None,
                error: Some(error),
            },
        },
        None => SepayStatusResponse {
            available: false,
            status: None,
            error: state.init_error.clone(),
        },
    }
}

#[tauri::command]
async fn test_sepay_connection(
    state: tauri::State<'_, AppStorageState>,
    session_token: String,
) -> Result<SepayConnectionTestResponse, ()> {
    let response = match &state.manager {
        Some(manager) => match manager
            .test_sepay_connection_with_endpoint(&session_token, SEPAY_TRANSACTIONS_ENDPOINT)
            .await
        {
            Ok(result) => SepayConnectionTestResponse {
                available: true,
                result: Some(result),
                error: None,
            },
            Err(error) => SepayConnectionTestResponse {
                available: false,
                result: None,
                error: Some(error),
            },
        },
        None => SepayConnectionTestResponse {
            available: false,
            result: None,
            error: state.init_error.clone(),
        },
    };
    Ok(response)
}

#[tauri::command]
async fn verify_sepay_qr_payment(
    state: tauri::State<'_, AppStorageState>,
    session_token: String,
    input: VerifySepayQrInput,
) -> Result<VerifySepayQrResponse, ()> {
    let response = match &state.manager {
        Some(manager) => match manager
            .verify_sepay_qr_payment_with_endpoint(
                &session_token,
                input,
                SEPAY_TRANSACTIONS_ENDPOINT,
            )
            .await
        {
            Ok(mut verification) => {
                if verification.status == "CONFIRMED" {
                    if let Some(ref mut payment) = verification.payment {
                        auto_print_qr_receipt(manager, payment);
                    }
                    trigger_background_cloud_sync(manager, "verify_sepay_qr_payment");
                }
                VerifySepayQrResponse {
                    available: true,
                    verification: Some(verification),
                    error: None,
                }
            }
            Err(error) => VerifySepayQrResponse {
                available: false,
                verification: None,
                error: Some(error),
            },
        },
        None => VerifySepayQrResponse {
            available: false,
            verification: None,
            error: state.init_error.clone(),
        },
    };
    Ok(response)
}

#[derive(Debug, Clone, Serialize)]
pub struct PayosStatusResponse {
    pub available: bool,
    pub status: Option<PayosConfigStatus>,
    pub error: Option<StorageError>,
}

#[derive(Debug, Clone, Serialize)]
pub struct PayosConnectionTestResponse {
    pub available: bool,
    pub result: Option<PayosConnectionTestResult>,
    pub error: Option<StorageError>,
}

#[derive(Debug, Clone, Serialize)]
pub struct CreatePayosQrResponse {
    pub available: bool,
    pub link: Option<PayosQrPaymentLink>,
    pub error: Option<StorageError>,
}

#[derive(Debug, Clone, Serialize)]
pub struct VerifyPayosQrResponse {
    pub available: bool,
    pub verification: Option<VerifyPayosQrResult>,
    pub error: Option<StorageError>,
}

#[tauri::command]
fn get_payos_status(
    state: tauri::State<'_, AppStorageState>,
    session_token: String,
) -> PayosStatusResponse {
    match &state.manager {
        Some(manager) => match manager.get_payos_status(&session_token) {
            Ok(status) => PayosStatusResponse {
                available: true,
                status: Some(status),
                error: None,
            },
            Err(error) => PayosStatusResponse {
                available: false,
                status: None,
                error: Some(error),
            },
        },
        None => PayosStatusResponse {
            available: false,
            status: None,
            error: state.init_error.clone(),
        },
    }
}

#[tauri::command]
fn configure_payos(
    state: tauri::State<'_, AppStorageState>,
    session_token: String,
    input: ConfigurePayosInput,
) -> PayosStatusResponse {
    match &state.manager {
        Some(manager) => match manager.configure_payos(&session_token, input) {
            Ok(status) => PayosStatusResponse {
                available: true,
                status: Some(status),
                error: None,
            },
            Err(error) => PayosStatusResponse {
                available: false,
                status: None,
                error: Some(error),
            },
        },
        None => PayosStatusResponse {
            available: false,
            status: None,
            error: state.init_error.clone(),
        },
    }
}

#[tauri::command]
async fn test_payos_connection(
    state: tauri::State<'_, AppStorageState>,
    session_token: String,
) -> Result<PayosConnectionTestResponse, ()> {
    let response = match &state.manager {
        Some(manager) => match manager
            .test_payos_connection_with_endpoint(&session_token, PAYOS_PAYMENT_REQUESTS_ENDPOINT)
            .await
        {
            Ok(result) => PayosConnectionTestResponse {
                available: true,
                result: Some(result),
                error: None,
            },
            Err(error) => PayosConnectionTestResponse {
                available: false,
                result: None,
                error: Some(error),
            },
        },
        None => PayosConnectionTestResponse {
            available: false,
            result: None,
            error: state.init_error.clone(),
        },
    };
    Ok(response)
}

#[tauri::command]
async fn create_payos_qr_link(
    state: tauri::State<'_, AppStorageState>,
    session_token: String,
    input: CreatePayosQrInput,
) -> Result<CreatePayosQrResponse, ()> {
    let response = match &state.manager {
        Some(manager) => match manager
            .create_payos_qr_link_with_endpoint(
                &session_token,
                input,
                PAYOS_PAYMENT_REQUESTS_ENDPOINT,
            )
            .await
        {
            Ok(link) => CreatePayosQrResponse {
                available: true,
                link: Some(link),
                error: None,
            },
            Err(error) => CreatePayosQrResponse {
                available: false,
                link: None,
                error: Some(error),
            },
        },
        None => CreatePayosQrResponse {
            available: false,
            link: None,
            error: state.init_error.clone(),
        },
    };
    Ok(response)
}

#[tauri::command]
async fn verify_payos_qr_payment(
    state: tauri::State<'_, AppStorageState>,
    session_token: String,
    input: VerifyPayosQrInput,
) -> Result<VerifyPayosQrResponse, ()> {
    let response = match &state.manager {
        Some(manager) => match manager
            .verify_payos_qr_payment_with_endpoint(
                &session_token,
                input,
                PAYOS_PAYMENT_REQUESTS_ENDPOINT,
            )
            .await
        {
            Ok(mut verification) => {
                if verification.status == "CONFIRMED" {
                    if let Some(ref mut payment) = verification.payment {
                        auto_print_qr_receipt(manager, payment);
                    }
                    trigger_background_cloud_sync(manager, "verify_payos_qr_payment");
                }
                VerifyPayosQrResponse {
                    available: true,
                    verification: Some(verification),
                    error: None,
                }
            }
            Err(error) => VerifyPayosQrResponse {
                available: false,
                verification: None,
                error: Some(error),
            },
        },
        None => VerifyPayosQrResponse {
            available: false,
            verification: None,
            error: state.init_error.clone(),
        },
    };
    Ok(response)
}

#[derive(Debug, Clone, Serialize)]
pub struct OpenPortalUrlResponse {
    pub ok: bool,
    pub error: Option<StorageError>,
}

fn is_allowed_bank_portal_host(host: &str) -> bool {
    let lower = host.to_ascii_lowercase();
    lower == "my.payos.vn"
        || lower == "payos.vn"
        || lower.ends_with(".payos.vn")
        || lower == "my.sepay.vn"
        || lower == "sepay.vn"
        || lower.ends_with(".sepay.vn")
}

#[tauri::command]
fn open_bank_portal_url(
    state: tauri::State<'_, AppStorageState>,
    session_token: String,
    url: String,
) -> OpenPortalUrlResponse {
    if let Some(manager) = &state.manager {
        if let Err(error) = manager.require_role(&session_token, "ADMIN") {
            return OpenPortalUrlResponse {
                ok: false,
                error: Some(error),
            };
        }
    } else {
        return OpenPortalUrlResponse {
            ok: false,
            error: state.init_error.clone(),
        };
    }

    let trimmed = url.trim();
    if trimmed.is_empty()
        || trimmed
            .bytes()
            .any(|b| b.is_ascii_whitespace() || b.is_ascii_control())
    {
        return OpenPortalUrlResponse {
            ok: false,
            error: Some(StorageError::ValidationFailed(
                "Đường dẫn cổng ngân hàng không hợp lệ.".into(),
            )),
        };
    }
    let parsed = match reqwest::Url::parse(trimmed) {
        Ok(u) => u,
        Err(_) => {
            return OpenPortalUrlResponse {
                ok: false,
                error: Some(StorageError::ValidationFailed(
                    "Đường dẫn cổng ngân hàng không hợp lệ.".into(),
                )),
            }
        }
    };
    if parsed.scheme() != "https" || !parsed.host_str().is_some_and(is_allowed_bank_portal_host) {
        return OpenPortalUrlResponse {
            ok: false,
            error: Some(StorageError::ValidationFailed(
                "Chỉ cho phép mở đường dẫn HTTPS chính thức của payOS hoặc SePay.".into(),
            )),
        };
    }

    #[cfg(target_os = "windows")]
    let spawn_result = std::process::Command::new("rundll32")
        .arg("url.dll,FileProtocolHandler")
        .arg(parsed.as_str())
        .spawn();
    #[cfg(target_os = "macos")]
    let spawn_result = std::process::Command::new("open")
        .arg(parsed.as_str())
        .spawn();
    #[cfg(all(unix, not(target_os = "macos")))]
    let spawn_result = std::process::Command::new("xdg-open")
        .arg(parsed.as_str())
        .spawn();

    match spawn_result {
        Ok(_) => OpenPortalUrlResponse {
            ok: true,
            error: None,
        },
        Err(err) => OpenPortalUrlResponse {
            ok: false,
            error: Some(StorageError::QueryFailed(format!(
                "Không thể mở trình duyệt mặc định: {err}"
            ))),
        },
    }
}

#[tauri::command]
fn confirm_qr_payment(
    state: tauri::State<'_, AppStorageState>,
    session_token: String,
    input: ConfirmCashPaymentInput,
    bank_reference: String,
) -> CashPaymentResponse {
    match &state.manager {
        Some(manager) => match manager.confirm_qr_payment(&session_token, input, &bank_reference) {
            Ok(mut payment) => {
                auto_print_qr_receipt(manager, &mut payment);
                trigger_background_cloud_sync(manager, "confirm_qr_payment");
                CashPaymentResponse {
                    available: true,
                    payment: Some(payment),
                    error: None,
                }
            }
            Err(error) => CashPaymentResponse {
                available: false,
                payment: None,
                error: Some(error),
            },
        },
        None => CashPaymentResponse {
            available: false,
            payment: None,
            error: state.init_error.clone(),
        },
    }
}

fn auto_print_qr_receipt(manager: &StorageManager, payment: &mut ConfirmCashPaymentResult) {
    let job = match manager.auto_receipt_for_payment(&payment.payment_id) {
        Ok(Some(job)) => job,
        Ok(None) => {
            payment.auto_print_error = Some("Không tìm thấy bill tự động của giao dịch.".into());
            return;
        }
        Err(error) => {
            payment.auto_print_error = Some(error.to_string());
            return;
        }
    };
    payment.auto_print_status = Some(job.status.clone());
    if job.status != "PRINT_PENDING" {
        payment.auto_print_error = (!job.last_error.is_empty()).then_some(job.last_error);
        return;
    }
    let printers = match list_system_printers() {
        Ok(printers) => printers,
        Err(error) => {
            payment.auto_print_error = Some(error);
            return;
        }
    };
    let Some(default_printer) = printers.into_iter().find(|printer| printer.is_default) else {
        payment.auto_print_error =
            Some("Chưa có máy in mặc định trên Windows; bill đang chờ in.".into());
        return;
    };
    let lower_name = default_printer.name.to_ascii_lowercase();
    let is_virtual_printer = lower_name.contains("onenote")
        || lower_name.contains("print to pdf")
        || lower_name.contains("xps document writer")
        || lower_name == "fax";
    if is_virtual_printer {
        payment.auto_print_error = Some(format!(
            "Máy in mặc định Windows đang là máy in ảo ({}). Bấm 'Xem & In bill' hoặc chọn máy in hóa đơn trong Hàng đợi in bill.",
            default_printer.name
        ));
        return;
    }
    let printer = WindowsSpoolerPrinter::new(default_printer.name);
    match manager.dispatch_print_job(&job.print_job_id, &printer) {
        Ok(dispatched) => {
            payment.auto_print_status = Some(dispatched.status);
            payment.auto_print_error =
                (!dispatched.last_error.is_empty()).then_some(dispatched.last_error);
        }
        Err(error) => payment.auto_print_error = Some(error.to_string()),
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct StoreSettingsResponse {
    pub available: bool,
    pub settings: Option<StoreSettingsRecord>,
    pub error: Option<StorageError>,
}

#[derive(Debug, Clone, Serialize)]
pub struct LaunchAtStartupResponse {
    pub available: bool,
    pub status: Option<LaunchAtStartupStatus>,
    pub error: Option<StorageError>,
}

#[derive(Debug, Clone, Serialize)]
pub struct RecipeConsumptionResponse {
    pub available: bool,
    pub result: Option<RecipeConsumptionResult>,
    pub error: Option<StorageError>,
}

#[derive(Debug, Clone, Serialize)]
pub struct WorkspaceOpsResponse {
    pub available: bool,
    pub snapshot: Option<WorkspaceOpsSnapshot>,
    pub error: Option<StorageError>,
}

#[tauri::command]
fn get_store_settings(
    state: tauri::State<'_, AppStorageState>,
    session_token: String,
) -> StoreSettingsResponse {
    match &state.manager {
        Some(manager) => match manager.get_store_settings(&session_token) {
            Ok(settings) => StoreSettingsResponse {
                available: true,
                settings,
                error: None,
            },
            Err(error) => StoreSettingsResponse {
                available: false,
                settings: None,
                error: Some(error),
            },
        },
        None => StoreSettingsResponse {
            available: false,
            settings: None,
            error: state.init_error.clone(),
        },
    }
}

#[tauri::command]
fn save_store_settings(
    state: tauri::State<'_, AppStorageState>,
    session_token: String,
    input: StoreSettingsRecord,
) -> StoreSettingsResponse {
    match &state.manager {
        Some(manager) => match manager.save_store_settings(&session_token, input) {
            Ok(settings) => StoreSettingsResponse {
                available: true,
                settings: Some(settings),
                error: None,
            },
            Err(error) => StoreSettingsResponse {
                available: false,
                settings: None,
                error: Some(error),
            },
        },
        None => StoreSettingsResponse {
            available: false,
            settings: None,
            error: state.init_error.clone(),
        },
    }
}

#[tauri::command]
fn get_launch_at_startup_status(
    state: tauri::State<'_, AppStorageState>,
    session_token: String,
) -> LaunchAtStartupResponse {
    let Some(manager) = &state.manager else {
        return LaunchAtStartupResponse {
            available: false,
            status: None,
            error: state.init_error.clone(),
        };
    };
    if let Err(error) = manager.require_role(&session_token, "STAFF") {
        return LaunchAtStartupResponse {
            available: false,
            status: None,
            error: Some(error),
        };
    }
    match autostart::get_status() {
        Ok(status) => LaunchAtStartupResponse {
            available: true,
            status: Some(status),
            error: None,
        },
        Err(error) => LaunchAtStartupResponse {
            available: false,
            status: None,
            error: Some(error),
        },
    }
}

#[tauri::command]
fn set_launch_at_startup(
    state: tauri::State<'_, AppStorageState>,
    session_token: String,
    enabled: bool,
) -> LaunchAtStartupResponse {
    let Some(manager) = &state.manager else {
        return LaunchAtStartupResponse {
            available: false,
            status: None,
            error: state.init_error.clone(),
        };
    };
    if let Err(error) = manager.require_role(&session_token, "ADMIN") {
        return LaunchAtStartupResponse {
            available: false,
            status: None,
            error: Some(error),
        };
    }
    match autostart::set_enabled(enabled) {
        Ok(status) => LaunchAtStartupResponse {
            available: true,
            status: Some(status),
            error: None,
        },
        Err(error) => LaunchAtStartupResponse {
            available: false,
            status: None,
            error: Some(error),
        },
    }
}

#[tauri::command]
fn get_workspace_ops_data(
    state: tauri::State<'_, AppStorageState>,
    session_token: String,
) -> WorkspaceOpsResponse {
    match &state.manager {
        Some(manager) => match manager.get_workspace_ops_data(&session_token) {
            Ok(snapshot) => WorkspaceOpsResponse {
                available: true,
                snapshot: Some(snapshot),
                error: None,
            },
            Err(error) => WorkspaceOpsResponse {
                available: false,
                snapshot: None,
                error: Some(error),
            },
        },
        None => WorkspaceOpsResponse {
            available: false,
            snapshot: None,
            error: state.init_error.clone(),
        },
    }
}

/// Trừ kho theo công thức cho các đơn đã thanh toán chưa được trừ (idempotent).
#[tauri::command]
fn apply_recipe_stock_consumption(
    state: tauri::State<'_, AppStorageState>,
    session_token: String,
) -> RecipeConsumptionResponse {
    match &state.manager {
        Some(manager) => match manager.apply_recipe_stock_consumption(&session_token) {
            Ok(result) => {
                if result.processed_orders > 0 {
                    trigger_background_cloud_sync(manager, "apply_recipe_stock_consumption");
                }
                RecipeConsumptionResponse {
                    available: true,
                    result: Some(result),
                    error: None,
                }
            }
            Err(error) => RecipeConsumptionResponse {
                available: false,
                result: None,
                error: Some(error),
            },
        },
        None => RecipeConsumptionResponse {
            available: false,
            result: None,
            error: state.init_error.clone(),
        },
    }
}

#[tauri::command]
fn save_workspace_ops_data(
    state: tauri::State<'_, AppStorageState>,
    session_token: String,
    input: SaveWorkspaceOpsInput,
) -> WorkspaceOpsResponse {
    match &state.manager {
        Some(manager) => match manager.save_workspace_ops_data(&session_token, input) {
            Ok(snapshot) => {
                trigger_background_cloud_sync(manager, "save_workspace_ops_data");
                WorkspaceOpsResponse {
                    available: true,
                    snapshot: Some(snapshot),
                    error: None,
                }
            }
            Err(error) => WorkspaceOpsResponse {
                available: false,
                snapshot: None,
                error: Some(error),
            },
        },
        None => WorkspaceOpsResponse {
            available: false,
            snapshot: None,
            error: state.init_error.clone(),
        },
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct DemoSheetCsvResponse {
    pub available: bool,
    pub bundle: Option<RawDemoSheetCsvBundle>,
    pub error: Option<StorageError>,
}

#[derive(Debug, Clone, Serialize)]
pub struct DemoSheetSnapshotResponse {
    pub available: bool,
    pub snapshot: Option<serde_json::Value>,
    pub error: Option<StorageError>,
}

#[tauri::command]
async fn fetch_demo_sheet_tabs(
    state: tauri::State<'_, AppStorageState>,
    session_token: String,
) -> Result<DemoSheetCsvResponse, ()> {
    if let Some(manager) = &state.manager {
        if let Err(error) = manager.require_role(&session_token, "ADMIN") {
            return Ok(DemoSheetCsvResponse {
                available: false,
                bundle: None,
                error: Some(error),
            });
        }
    } else {
        return Ok(DemoSheetCsvResponse {
            available: false,
            bundle: None,
            error: state.init_error.clone(),
        });
    }
    match fetch_demo_sheet_csv_bundle().await {
        Ok(bundle) => Ok(DemoSheetCsvResponse {
            available: true,
            bundle: Some(bundle),
            error: None,
        }),
        Err(error) => Ok(DemoSheetCsvResponse {
            available: false,
            bundle: None,
            error: Some(error),
        }),
    }
}

#[tauri::command]
fn get_demo_sheet_snapshot(
    state: tauri::State<'_, AppStorageState>,
    session_token: String,
) -> DemoSheetSnapshotResponse {
    match &state.manager {
        Some(manager) => match manager.get_demo_sheet_snapshot(&session_token) {
            Ok(snapshot) => DemoSheetSnapshotResponse {
                available: true,
                snapshot,
                error: None,
            },
            Err(error) => DemoSheetSnapshotResponse {
                available: false,
                snapshot: None,
                error: Some(error),
            },
        },
        None => DemoSheetSnapshotResponse {
            available: false,
            snapshot: None,
            error: state.init_error.clone(),
        },
    }
}

#[tauri::command]
fn save_demo_sheet_snapshot(
    state: tauri::State<'_, AppStorageState>,
    session_token: String,
    snapshot: serde_json::Value,
) -> DemoSheetSnapshotResponse {
    match &state.manager {
        Some(manager) => match manager.save_demo_sheet_snapshot(&session_token, snapshot) {
            Ok(saved) => DemoSheetSnapshotResponse {
                available: true,
                snapshot: Some(saved),
                error: None,
            },
            Err(error) => DemoSheetSnapshotResponse {
                available: false,
                snapshot: None,
                error: Some(error),
            },
        },
        None => DemoSheetSnapshotResponse {
            available: false,
            snapshot: None,
            error: state.init_error.clone(),
        },
    }
}

#[tauri::command]
fn open_demo_sheet_in_browser(
    state: tauri::State<'_, AppStorageState>,
    session_token: String,
) -> OpenPortalUrlResponse {
    if let Some(manager) = &state.manager {
        if let Err(error) = manager.require_role(&session_token, "ADMIN") {
            return OpenPortalUrlResponse {
                ok: false,
                error: Some(error),
            };
        }
    } else {
        return OpenPortalUrlResponse {
            ok: false,
            error: state.init_error.clone(),
        };
    }

    #[cfg(target_os = "windows")]
    let spawn_result = std::process::Command::new("rundll32")
        .arg("url.dll,FileProtocolHandler")
        .arg(DEMO_SHEET_URL)
        .spawn();
    #[cfg(target_os = "macos")]
    let spawn_result = std::process::Command::new("open")
        .arg(DEMO_SHEET_URL)
        .spawn();
    #[cfg(all(unix, not(target_os = "macos")))]
    let spawn_result = std::process::Command::new("xdg-open")
        .arg(DEMO_SHEET_URL)
        .spawn();

    match spawn_result {
        Ok(_) => OpenPortalUrlResponse {
            ok: true,
            error: None,
        },
        Err(err) => OpenPortalUrlResponse {
            ok: false,
            error: Some(StorageError::QueryFailed(format!(
                "Không thể mở trình duyệt mặc định: {err}"
            ))),
        },
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct CloudSyncStatusResponse {
    pub available: bool,
    pub status: Option<CloudSyncStatus>,
    pub error: Option<StorageError>,
}

#[derive(Debug, Clone, Serialize)]
pub struct CloudSyncIndicatorResponse {
    pub available: bool,
    pub indicator: Option<CloudSyncIndicator>,
    pub error: Option<StorageError>,
}

#[derive(Debug, Clone, Serialize)]
pub struct CloudSyncNowResponse {
    pub available: bool,
    pub outcome: Option<CloudSyncNowOutcome>,
    pub error: Option<StorageError>,
}

#[tauri::command]
fn get_cloud_sync_indicator(
    state: tauri::State<'_, AppStorageState>,
    session_token: String,
) -> CloudSyncIndicatorResponse {
    match &state.manager {
        Some(manager) => match manager.get_cloud_sync_indicator(&session_token) {
            Ok(indicator) => CloudSyncIndicatorResponse {
                available: true,
                indicator: Some(indicator),
                error: None,
            },
            Err(error) => CloudSyncIndicatorResponse {
                available: false,
                indicator: None,
                error: Some(error),
            },
        },
        None => CloudSyncIndicatorResponse {
            available: false,
            indicator: None,
            error: state.init_error.clone(),
        },
    }
}

#[tauri::command]
fn get_cloud_sync_status(
    state: tauri::State<'_, AppStorageState>,
    session_token: String,
) -> CloudSyncStatusResponse {
    match &state.manager {
        Some(manager) => match manager.get_cloud_sync_status(&session_token) {
            Ok(status) => CloudSyncStatusResponse {
                available: true,
                status: Some(status),
                error: None,
            },
            Err(error) => CloudSyncStatusResponse {
                available: false,
                status: None,
                error: Some(error),
            },
        },
        None => CloudSyncStatusResponse {
            available: false,
            status: None,
            error: state.init_error.clone(),
        },
    }
}

#[tauri::command]
fn configure_cloud_sync(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppStorageState>,
    session_token: String,
    input: ConfigureCloudSyncInput,
) -> CloudSyncStatusResponse {
    match &state.manager {
        Some(manager) => match manager.configure_cloud_sync(&session_token, input) {
            Ok(status) => {
                if status.configured {
                    trigger_background_menu_pull(&app, manager, "configure_cloud_sync");
                    trigger_background_table_pull(&app, manager, "configure_cloud_sync");
                }
                CloudSyncStatusResponse {
                    available: true,
                    status: Some(status),
                    error: None,
                }
            }
            Err(error) => CloudSyncStatusResponse {
                available: false,
                status: None,
                error: Some(error),
            },
        },
        None => CloudSyncStatusResponse {
            available: false,
            status: None,
            error: state.init_error.clone(),
        },
    }
}

#[tauri::command]
async fn run_cloud_sync_now(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppStorageState>,
    session_token: String,
) -> Result<CloudSyncNowResponse, ()> {
    match &state.manager {
        Some(manager) => match manager.run_cloud_sync_now(&session_token).await {
            Ok(outcome) => {
                trigger_background_table_pull(&app, manager, "run_cloud_sync_now");
                Ok(CloudSyncNowResponse {
                    available: true,
                    outcome: Some(outcome),
                    error: None,
                })
            }
            Err(error) => Ok(CloudSyncNowResponse {
                available: false,
                outcome: None,
                error: Some(error),
            }),
        },
        None => Ok(CloudSyncNowResponse {
            available: false,
            outcome: None,
            error: state.init_error.clone(),
        }),
    }
}

fn loyalty_manager<'a>(
    state: &'a tauri::State<'_, AppStorageState>,
) -> Result<&'a Arc<StorageManager>, StorageError> {
    state.manager.as_ref().ok_or_else(|| {
        state
            .init_error
            .clone()
            .unwrap_or_else(|| StorageError::QueryFailed("Lưu trữ chưa sẵn sàng".into()))
    })
}

#[tauri::command]
async fn loyalty_get_rules(
    state: tauri::State<'_, AppStorageState>,
    session_token: String,
) -> Result<LoyaltyRuleRefresh, StorageError> {
    let manager = loyalty_manager(&state)?;
    manager.require_role(&session_token, "STAFF")?;
    manager.loyalty_refresh_rules_status().await
}

#[tauri::command]
fn loyalty_lookup_customer(
    state: tauri::State<'_, AppStorageState>,
    session_token: String,
    phone: String,
) -> Result<Option<LoyaltyCustomer>, StorageError> {
    let manager = loyalty_manager(&state)?;
    manager.require_role(&session_token, "STAFF")?;
    manager.loyalty_lookup_customer(&phone)
}

#[tauri::command]
fn loyalty_create_customer(
    state: tauri::State<'_, AppStorageState>,
    session_token: String,
    phone: String,
    display_name: Option<String>,
) -> Result<LoyaltyCustomer, StorageError> {
    let manager = loyalty_manager(&state)?;
    manager.require_role(&session_token, "STAFF")?;
    let created = manager.loyalty_create_customer(&phone, display_name.as_deref())?;
    trigger_background_cloud_sync(manager, "loyalty_create_customer");
    Ok(created)
}

#[tauri::command]
fn loyalty_attach_customer(
    state: tauri::State<'_, AppStorageState>,
    session_token: String,
    order_id: String,
    customer_id: Option<String>,
) -> Result<LoyaltyOrderSelection, StorageError> {
    let manager = loyalty_manager(&state)?;
    manager.require_role(&session_token, "STAFF")?;
    manager.loyalty_attach_customer(&order_id, customer_id.as_deref())
}

#[tauri::command]
fn loyalty_set_redeem(
    state: tauri::State<'_, AppStorageState>,
    session_token: String,
    order_id: String,
    points: i64,
) -> Result<LoyaltyOrderSelection, StorageError> {
    let manager = loyalty_manager(&state)?;
    manager.require_role(&session_token, "STAFF")?;
    manager.loyalty_set_redeem(&order_id, points)
}

#[tauri::command]
fn loyalty_member_card(
    state: tauri::State<'_, AppStorageState>,
    session_token: String,
    customer_id: String,
) -> Result<LoyaltyMemberCard, StorageError> {
    let manager = loyalty_manager(&state)?;
    manager.require_role(&session_token, "STAFF")?;
    manager.loyalty_member_card(&customer_id)
}

#[tauri::command]
async fn loyalty_refresh_customer(
    state: tauri::State<'_, AppStorageState>,
    session_token: String,
    customer_id: String,
) -> Result<LoyaltyCustomer, StorageError> {
    let manager = loyalty_manager(&state)?;
    manager.refresh_loyalty_balance_now(&session_token).await?;
    Ok(manager.loyalty_member_card(&customer_id)?.customer)
}

#[tauri::command]
fn loyalty_sync_status(
    state: tauri::State<'_, AppStorageState>,
    session_token: String,
) -> Result<LoyaltySyncStatus, StorageError> {
    let manager = loyalty_manager(&state)?;
    manager.require_role(&session_token, "STAFF")?;
    manager.loyalty_sync_status()
}

#[tauri::command]
fn loyalty_cancel_zero_total_order(
    state: tauri::State<'_, AppStorageState>,
    session_token: String,
    order_id: String,
    reason: String,
) -> Result<String, StorageError> {
    let manager = loyalty_manager(&state)?;
    let cancel_id = manager.loyalty_cancel_zero_total_order(&session_token, &order_id, &reason)?;
    trigger_background_cloud_sync(manager, "loyalty_cancel_zero_total_order");
    Ok(cancel_id)
}

#[tauri::command]
fn refund_payment(
    state: tauri::State<'_, AppStorageState>,
    session_token: String,
    input: RefundPaymentInput,
) -> RefundPaymentResponse {
    match &state.manager {
        Some(manager) => match manager.refund_payment(&session_token, input) {
            Ok(refund) => {
                trigger_background_cloud_sync(manager, "refund_payment");
                RefundPaymentResponse {
                    available: true,
                    refund: Some(refund),
                    error: None,
                }
            }
            Err(error) => RefundPaymentResponse {
                available: false,
                refund: None,
                error: Some(error),
            },
        },
        None => RefundPaymentResponse {
            available: false,
            refund: None,
            error: state.init_error.clone(),
        },
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct SalesHistoryResponse {
    pub available: bool,
    pub summary: Option<SalesHistorySummary>,
    pub error: Option<StorageError>,
}

#[tauri::command]
fn get_sales_history(
    state: tauri::State<'_, AppStorageState>,
    session_token: String,
) -> SalesHistoryResponse {
    match &state.manager {
        Some(manager) => {
            if let Err(error) = manager.require_role(&session_token, "STAFF") {
                return SalesHistoryResponse {
                    available: false,
                    summary: None,
                    error: Some(error),
                };
            }
            match manager.get_sales_history_summary() {
                Ok(summary) => SalesHistoryResponse {
                    available: true,
                    summary: Some(summary),
                    error: None,
                },
                Err(error) => SalesHistoryResponse {
                    available: false,
                    summary: None,
                    error: Some(error),
                },
            }
        }
        None => SalesHistoryResponse {
            available: false,
            summary: None,
            error: state.init_error.clone(),
        },
    }
}

#[tauri::command]
fn get_app_info() -> AppInfo {
    AppInfo::current()
}

#[tauri::command]
fn get_storage_diagnostics(
    state: tauri::State<'_, AppStorageState>,
    session_token: String,
) -> StorageDiagnosticsResponse {
    if let Some(manager) = &state.manager {
        if let Err(error) = manager.require_role(&session_token, "ADMIN") {
            return StorageDiagnosticsResponse {
                available: false,
                report: None,
                error: Some(error),
            };
        }
    }
    match &state.manager {
        Some(manager) => match manager.diagnostics() {
            Ok(report) => StorageDiagnosticsResponse {
                available: true,
                report: Some(report),
                error: None,
            },
            Err(err) => StorageDiagnosticsResponse {
                available: false,
                report: None,
                error: Some(err),
            },
        },
        None => StorageDiagnosticsResponse {
            available: false,
            report: None,
            error: state.init_error.clone(),
        },
    }
}

#[tauri::command]
fn get_catalog_snapshot(state: tauri::State<'_, AppStorageState>) -> CatalogSnapshotResponse {
    match &state.manager {
        Some(manager) => match manager.get_catalog_snapshot() {
            Ok(snapshot) => {
                let coffee_01_price = snapshot
                    .products
                    .iter()
                    .find(|p| p.id == "coffee_01")
                    .map(|p| p.base_price_vnd);
                println!(
                    "[BREWPOS_IPC_CALL] {}",
                    serde_json::json!({
                        "command": "get_catalog_snapshot",
                        "available": true,
                        "categories": snapshot.categories.len(),
                        "products": snapshot.products.len(),
                        "seed_state": snapshot.state.seed_state,
                        "coffee_01_price": coffee_01_price,
                    })
                );
                CatalogSnapshotResponse {
                    available: true,
                    snapshot: Some(snapshot),
                    error: None,
                }
            }
            Err(err) => {
                eprintln!("[BREWPOS_IPC_CALL] command=get_catalog_snapshot error={err}");
                CatalogSnapshotResponse {
                    available: false,
                    snapshot: None,
                    error: Some(err),
                }
            }
        },
        None => {
            eprintln!("[BREWPOS_IPC_CALL] command=get_catalog_snapshot error=storage_unavailable");
            CatalogSnapshotResponse {
                available: false,
                snapshot: None,
                error: state.init_error.clone(),
            }
        }
    }
}

#[tauri::command]
fn create_catalog_product(
    state: tauri::State<'_, AppStorageState>,
    session_token: String,
    input: CreateProductInput,
) -> CatalogSnapshotResponse {
    match &state.manager {
        Some(manager) => {
            if let Err(error) = manager.require_role(&session_token, "ADMIN") {
                return CatalogSnapshotResponse {
                    available: false,
                    snapshot: None,
                    error: Some(error),
                };
            }
            if let Err(error) = manager.create_product(input) {
                return CatalogSnapshotResponse {
                    available: false,
                    snapshot: None,
                    error: Some(error),
                };
            }
            match manager.get_catalog_snapshot() {
                Ok(snapshot) => CatalogSnapshotResponse {
                    available: true,
                    snapshot: Some(snapshot),
                    error: None,
                },
                Err(error) => CatalogSnapshotResponse {
                    available: false,
                    snapshot: None,
                    error: Some(error),
                },
            }
        }
        None => CatalogSnapshotResponse {
            available: false,
            snapshot: None,
            error: state.init_error.clone(),
        },
    }
}

#[tauri::command]
fn update_catalog_product(
    state: tauri::State<'_, AppStorageState>,
    session_token: String,
    input: UpdateProductInput,
) -> CatalogSnapshotResponse {
    match &state.manager {
        Some(manager) => {
            if let Err(error) = manager.require_role(&session_token, "ADMIN") {
                return CatalogSnapshotResponse {
                    available: false,
                    snapshot: None,
                    error: Some(error),
                };
            }
            if let Err(error) = manager.update_product(input) {
                return CatalogSnapshotResponse {
                    available: false,
                    snapshot: None,
                    error: Some(error),
                };
            }
            match manager.get_catalog_snapshot() {
                Ok(snapshot) => CatalogSnapshotResponse {
                    available: true,
                    snapshot: Some(snapshot),
                    error: None,
                },
                Err(error) => CatalogSnapshotResponse {
                    available: false,
                    snapshot: None,
                    error: Some(error),
                },
            }
        }
        None => CatalogSnapshotResponse {
            available: false,
            snapshot: None,
            error: state.init_error.clone(),
        },
    }
}

#[tauri::command]
fn get_menu_cache_status(state: tauri::State<'_, AppStorageState>) -> MenuCacheStatusResponse {
    match &state.manager {
        Some(manager) => match manager.menu_cache_status() {
            Ok(status) => MenuCacheStatusResponse {
                available: true,
                status: Some(status),
                error: None,
            },
            Err(error) => MenuCacheStatusResponse {
                available: false,
                status: None,
                error: Some(error),
            },
        },
        None => MenuCacheStatusResponse {
            available: false,
            status: None,
            error: state.init_error.clone(),
        },
    }
}

#[tauri::command]
fn get_product_by_id(
    state: tauri::State<'_, AppStorageState>,
    product_id: String,
) -> CatalogProductResponse {
    match &state.manager {
        Some(manager) => match manager.get_product_by_id(&product_id) {
            Ok(product) => CatalogProductResponse {
                available: true,
                product,
                error: None,
            },
            Err(err) => CatalogProductResponse {
                available: false,
                product: None,
                error: Some(err),
            },
        },
        None => CatalogProductResponse {
            available: false,
            product: None,
            error: state.init_error.clone(),
        },
    }
}

#[tauri::command]
fn save_draft_or_open_order(
    state: tauri::State<'_, AppStorageState>,
    session_token: String,
    input: SaveOrderInput,
) -> SaveOrderResponse {
    if let Some(manager) = &state.manager {
        if let Err(error) = manager.require_role(&session_token, "STAFF") {
            return SaveOrderResponse {
                available: false,
                order: None,
                error: Some(error),
            };
        }
    }
    match &state.manager {
        Some(manager) => match manager.save_authorized_order(input) {
            Ok(order) => {
                println!(
                    "[BREWPOS_IPC_CALL] {}",
                    serde_json::json!({
                        "command": "save_draft_or_open_order",
                        "order_id": order.order_id,
                        "order_code": order.order_code,
                        "status": order.status,
                        "revision": order.revision,
                        "total_vnd": order.total_vnd,
                    })
                );
                SaveOrderResponse {
                    available: true,
                    order: Some(order),
                    error: None,
                }
            }
            Err(err) => SaveOrderResponse {
                available: false,
                order: None,
                error: Some(err),
            },
        },
        None => SaveOrderResponse {
            available: false,
            order: None,
            error: state.init_error.clone(),
        },
    }
}

#[tauri::command]
fn list_unpaid_orders(
    state: tauri::State<'_, AppStorageState>,
    session_token: String,
) -> UnpaidOrdersResponse {
    if let Some(manager) = &state.manager {
        if let Err(error) = manager.require_role(&session_token, "STAFF") {
            return UnpaidOrdersResponse {
                available: false,
                orders: Vec::new(),
                error: Some(error),
            };
        }
    }
    match &state.manager {
        Some(manager) => match manager.list_unpaid_orders() {
            Ok(orders) => {
                println!(
                    "[BREWPOS_IPC_CALL] {}",
                    serde_json::json!({
                        "command": "list_unpaid_orders",
                        "count": orders.len(),
                    })
                );
                UnpaidOrdersResponse {
                    available: true,
                    orders,
                    error: None,
                }
            }
            Err(err) => UnpaidOrdersResponse {
                available: false,
                orders: Vec::new(),
                error: Some(err),
            },
        },
        None => UnpaidOrdersResponse {
            available: false,
            orders: Vec::new(),
            error: state.init_error.clone(),
        },
    }
}

#[tauri::command]
fn cancel_unpaid_order(
    state: tauri::State<'_, AppStorageState>,
    session_token: String,
    order_id: String,
    expected_revision: i64,
) -> CancelUnpaidOrderResponse {
    let Some(manager) = &state.manager else {
        return CancelUnpaidOrderResponse {
            available: false,
            error: state.init_error.clone(),
        };
    };
    if let Err(error) = manager.require_role(&session_token, "STAFF") {
        return CancelUnpaidOrderResponse {
            available: false,
            error: Some(error),
        };
    }
    match manager.transition_order_status(
        &order_id,
        OrderStatus::Cancelled,
        Some(expected_revision),
    ) {
        Ok(_) => CancelUnpaidOrderResponse {
            available: true,
            error: None,
        },
        Err(error) => CancelUnpaidOrderResponse {
            available: false,
            error: Some(error),
        },
    }
}

#[tauri::command]
fn get_order_detail(
    state: tauri::State<'_, AppStorageState>,
    session_token: String,
    order_id: String,
) -> OrderDetailResponse {
    if let Some(manager) = &state.manager {
        if let Err(error) = manager.require_role(&session_token, "STAFF") {
            return OrderDetailResponse {
                available: false,
                order: None,
                error: Some(error),
            };
        }
    }
    match &state.manager {
        Some(manager) => match manager.get_order_detail(&order_id) {
            Ok(order) => {
                println!(
                    "[BREWPOS_IPC_CALL] {}",
                    serde_json::json!({
                        "command": "get_order_detail",
                        "order_id": order_id,
                        "found": order.is_some(),
                    })
                );
                OrderDetailResponse {
                    available: true,
                    order,
                    error: None,
                }
            }
            Err(err) => OrderDetailResponse {
                available: false,
                order: None,
                error: Some(err),
            },
        },
        None => OrderDetailResponse {
            available: false,
            order: None,
            error: state.init_error.clone(),
        },
    }
}

fn initialize_storage_for_app(app: &tauri::AppHandle) -> AppStorageState {
    let db_path = match resolve_app_db_path(app) {
        Ok(path) => path,
        Err(err) => {
            eprintln!("[BREWPOS_STORAGE_INIT] status=error detail={err}");
            return AppStorageState {
                manager: None,
                init_error: Some(err),
            };
        }
    };

    let manager = match StorageManager::open(StorageConfig::new(db_path)) {
        Ok(m) => m,
        Err(err) => {
            eprintln!("[BREWPOS_STORAGE_INIT] status=error detail={err}");
            return AppStorageState {
                manager: None,
                init_error: Some(err),
            };
        }
    };

    let boot_count = manager.increment_boot_counter().unwrap_or(0);

    if let Ok(probe_id) = std::env::var("BREWPOS_PROBE_WRITE_ID") {
        let trimmed = probe_id.trim();
        if !trimmed.is_empty() {
            match manager.write_persistence_probe(
                trimmed,
                "BP-08 Restart Probe",
                "brewpos-sqlite-restart-ok",
            ) {
                Ok(()) => {
                    println!(
                        "[BREWPOS_STORAGE_PROBE_WRITE] {}",
                        serde_json::json!({
                            "probe_id": trimmed,
                            "boot_count": boot_count,
                            "db_path": manager.db_path().display().to_string(),
                        })
                    );
                }
                Err(err) => {
                    eprintln!("[BREWPOS_STORAGE_PROBE_WRITE] status=error detail={err}");
                }
            }
        }
    }

    if let Ok(probe_id) = std::env::var("BREWPOS_PROBE_READ_ID") {
        let trimmed = probe_id.trim();
        if !trimmed.is_empty() {
            match manager.read_persistence_probe(trimmed) {
                Ok(record) => {
                    println!(
                        "[BREWPOS_STORAGE_PROBE_READ] {}",
                        serde_json::json!({
                            "probe_id": trimmed,
                            "found": record.is_some(),
                            "record": record,
                            "boot_count": boot_count,
                            "db_path": manager.db_path().display().to_string(),
                        })
                    );
                }
                Err(err) => {
                    eprintln!("[BREWPOS_STORAGE_PROBE_READ] status=error detail={err}");
                }
            }
        }
    }

    if let Ok(report) = manager.diagnostics() {
        println!(
            "[BREWPOS_STORAGE_INIT] {}",
            serde_json::json!({
                "status": "ok",
                "boot_count": boot_count,
                "report": report,
            })
        );
    }

    // Isolated BP-09 restart verification harness: ONLY runs when both BREWPOS_TEST_DB_PATH
    // and BREWPOS_BP09_RESTART_ACTION are explicitly provided on a disposable test database.
    let has_isolated_test_db = std::env::var(TEST_DB_PATH_ENV)
        .map(|val| !val.trim().is_empty())
        .unwrap_or(false);
    if has_isolated_test_db {
        if let Ok(action) = std::env::var("BREWPOS_BP09_RESTART_ACTION") {
            match action.trim() {
                "mutate" => {
                    let updated = manager.update_product(UpdateProductInput {
                        id: "coffee_01".to_string(),
                        category_id: "coffee".to_string(),
                        name: "Đen đá (Test Persist)".to_string(),
                        base_price_vnd: 35000,
                        currency: "VND".to_string(),
                        image_path: "images/coffee/den_da.jpg".to_string(),
                        is_active: true,
                        is_available: true,
                    });
                    let created = manager.create_product(CreateProductInput {
                        id: "bp09_test_product".to_string(),
                        category_id: "coffee".to_string(),
                        name: "Cà phê test BP-09".to_string(),
                        base_price_vnd: 42000,
                        currency: "VND".to_string(),
                        image_path: "images/coffee/den_da.jpg".to_string(),
                        image_width: 640,
                        image_height: 640,
                        image_source: "bp09_test_harness".to_string(),
                        ai_generated: false,
                        is_active: true,
                        is_available: true,
                        sort_order: 999,
                    });
                    let hidden = manager.update_product(UpdateProductInput {
                        id: "coffee_04".to_string(),
                        category_id: "coffee".to_string(),
                        name: "Caffe sữa tươi kem béo".to_string(),
                        base_price_vnd: 45000,
                        currency: "VND".to_string(),
                        image_path: "images/coffee/caffe_sua_tuoi_kem_beo.jpg".to_string(),
                        is_active: false,
                        is_available: true,
                    });
                    let snapshot = manager.get_catalog_snapshot();
                    println!(
                        "[BREWPOS_BP09_MUTATE] {}",
                        serde_json::json!({
                            "boot_count": boot_count,
                            "updated_ok": updated.is_ok(),
                            "created_ok": created.is_ok(),
                            "hidden_ok": hidden.is_ok(),
                            "state": snapshot.as_ref().ok().map(|s| &s.state),
                        })
                    );
                }
                "verify" => {
                    let snapshot = manager.get_catalog_snapshot().ok();
                    let coffee_01 = manager.get_product_by_id("coffee_01").ok().flatten();
                    let test_item = manager
                        .get_product_by_id("bp09_test_product")
                        .ok()
                        .flatten();
                    let hidden_item = manager.get_product_by_id("coffee_04").ok().flatten();
                    println!(
                        "[BREWPOS_BP09_VERIFY] {}",
                        serde_json::json!({
                            "boot_count": boot_count,
                            "state": snapshot.as_ref().map(|s| &s.state),
                            "active_categories_len": snapshot.as_ref().map(|s| s.categories.len()),
                            "active_products_len": snapshot.as_ref().map(|s| s.products.len()),
                            "coffee_01": coffee_01,
                            "bp09_test_product": test_item,
                            "coffee_04": hidden_item,
                        })
                    );
                }
                _ => {}
            }
        }
        if let Ok(action) = std::env::var("BREWPOS_BP10_RESTART_ACTION") {
            match action.trim() {
                "seed_order" => {
                    let saved = manager.save_draft_or_open_order(SaveOrderInput {
                        order_id: None,
                        expected_revision: None,
                        client_save_key: Some("bp10-restart-probe-key".to_string()),
                        target_status: "OPEN".to_string(),
                        note: "Đơn thử restart BP-10".to_string(),
                        discount_vnd: 0,
                        service_mode: None,
                        table_id: None,
                        lines: vec![
                            SaveOrderLineInput {
                                product_id: "coffee_01".to_string(),
                                product_name_snapshot: "Đen đá".to_string(),
                                image_src_snapshot: "/photodata/images/coffee/den_da.jpg"
                                    .to_string(),
                                base_price_snapshot_vnd: 30000,
                                size_id_snapshot: None,
                                size_label_snapshot: None,
                                size_adjustment_snapshot_vnd: 0,
                                quantity: 2,
                                note: "Ít đường".to_string(),
                                configuration_key: "coffee_01__no-size____Ít đường".to_string(),
                                modifiers: vec![],
                            },
                            SaveOrderLineInput {
                                product_id: "milk_tea_02".to_string(),
                                product_name_snapshot: "Trà sữa trân châu đường đen".to_string(),
                                image_src_snapshot:
                                    "/photodata/images/milk_tea/tra_sua_tran_chau_duong_den.jpg"
                                        .to_string(),
                                base_price_snapshot_vnd: 40000,
                                size_id_snapshot: None,
                                size_label_snapshot: None,
                                size_adjustment_snapshot_vnd: 0,
                                quantity: 1,
                                note: "Ít đá".to_string(),
                                configuration_key: "milk_tea_02__no-size__topping_01:1:5000__Ít đá"
                                    .to_string(),
                                modifiers: vec![SaveOrderModifierInput {
                                    modifier_id: "topping_01".to_string(),
                                    group_id: "topping".to_string(),
                                    name_snapshot: "Trân châu đen".to_string(),
                                    price_snapshot_vnd: 5000,
                                    quantity: 1,
                                    origin: "SOURCE_DATA".to_string(),
                                }],
                            },
                        ],
                    });
                    // Also mutate catalog price for coffee_01 from 30000 -> 35000 to prove snapshot stays 30000 across restart!
                    let catalog_bumped = manager.update_product(UpdateProductInput {
                        id: "coffee_01".to_string(),
                        category_id: "coffee".to_string(),
                        name: "Đen đá".to_string(),
                        base_price_vnd: 35000,
                        currency: "VND".to_string(),
                        image_path: "images/coffee/den_da.jpg".to_string(),
                        is_active: true,
                        is_available: true,
                    });
                    println!(
                        "[BREWPOS_BP10_SEED] {}",
                        serde_json::json!({
                            "boot_count": boot_count,
                            "saved_ok": saved.is_ok(),
                            "catalog_bumped_ok": catalog_bumped.is_ok(),
                            "order": saved.ok(),
                        })
                    );
                }
                "verify_order" => {
                    let unpaid = manager.list_unpaid_orders().ok().unwrap_or_default();
                    let detail = unpaid
                        .first()
                        .and_then(|o| manager.get_order_detail(&o.order_id).ok().flatten());
                    let catalog_coffee_01 = manager.get_product_by_id("coffee_01").ok().flatten();
                    println!(
                        "[BREWPOS_BP10_VERIFY] {}",
                        serde_json::json!({
                            "boot_count": boot_count,
                            "unpaid_count": unpaid.len(),
                            "order": detail,
                            "catalog_coffee_01_price": catalog_coffee_01.map(|p| p.base_price_vnd),
                        })
                    );
                }
                _ => {}
            }
        }
        if std::env::var(TEST_DB_PATH_ENV).is_ok() {
            if let Ok(action) = std::env::var("BREWPOS_BP11_RESTART_ACTION") {
                let payment_input = |order_id: String| ConfirmCashPaymentInput {
                    order_id,
                    expected_revision: 1,
                    tendered_vnd: 50000,
                    idempotency_key: "bp11-native-restart-payment".to_string(),
                };
                match action.trim() {
                    "pay" => {
                        let _ = manager.open_cash_shift(0, "bp11-native-restart-shift");
                        let saved = manager.save_draft_or_open_order(SaveOrderInput {
                            order_id: None,
                            expected_revision: None,
                            client_save_key: Some("bp11-native-restart-order".to_string()),
                            target_status: "OPEN".to_string(),
                            note: "BP-11 restart probe".to_string(),
                            discount_vnd: 0,
                            service_mode: None,
                            table_id: None,
                            lines: vec![SaveOrderLineInput {
                                product_id: "coffee_01".to_string(),
                                product_name_snapshot: "Đen đá".to_string(),
                                image_src_snapshot: String::new(),
                                base_price_snapshot_vnd: 30000,
                                size_id_snapshot: None,
                                size_label_snapshot: None,
                                size_adjustment_snapshot_vnd: 0,
                                quantity: 1,
                                note: String::new(),
                                configuration_key: "bp11-native-restart-line".to_string(),
                                modifiers: vec![],
                            }],
                        });
                        let payment = saved.as_ref().ok().map(|order| {
                            manager.confirm_cash_payment(payment_input(order.order_id.clone()))
                        });
                        println!(
                            "[BREWPOS_BP11_NATIVE_PAY] {}",
                            serde_json::json!({
                                "boot_count": boot_count,
                                "order_id": saved.as_ref().ok().map(|o| &o.order_id),
                                "payment": payment,
                            })
                        );
                    }
                    "verify" => {
                        let order_id = manager
                            .get_order_detail_by_client_save_key("bp11-native-restart-order")
                            .ok()
                            .flatten()
                            .map(|order| order.order_id);
                        let order = order_id
                            .as_ref()
                            .and_then(|id| manager.get_order_detail(id).ok().flatten());
                        let replay =
                            order_id.map(|id| manager.confirm_cash_payment(payment_input(id)));
                        println!(
                            "[BREWPOS_BP11_NATIVE_VERIFY] {}",
                            serde_json::json!({
                                "boot_count": boot_count,
                                "order": order,
                                "replay": replay,
                            })
                        );
                    }
                    _ => {}
                }
            }
        }
    }

    AppStorageState {
        manager: Some(Arc::new(manager)),
        init_error: None,
    }
}

// ---- Table management from the POS "Quản trị" screen (Claude, 2026-12-16; see cloud_admin_tables.rs) ----

fn cloud_admin_manager(
    state: &tauri::State<'_, AppStorageState>,
) -> Result<Arc<StorageManager>, cloud_admin_tables::CloudAdminError> {
    state
        .manager
        .clone()
        .ok_or_else(|| cloud_admin_tables::CloudAdminError {
            kind: "SERVER".into(),
            message: "Lưu trữ trên máy chưa sẵn sàng.".into(),
        })
}

#[tauri::command]
fn cloud_admin_status(
    state: tauri::State<'_, AppStorageState>,
    sessions: tauri::State<'_, cloud_admin_tables::CloudAdminSessions>,
    session_token: String,
) -> Result<cloud_admin_tables::CloudAdminStatus, cloud_admin_tables::CloudAdminError> {
    let manager = cloud_admin_manager(&state)?;
    sessions.status(&manager, &session_token)
}

#[tauri::command]
async fn cloud_admin_login(
    state: tauri::State<'_, AppStorageState>,
    sessions: tauri::State<'_, cloud_admin_tables::CloudAdminSessions>,
    session_token: String,
    username: String,
    password: String,
) -> Result<cloud_admin_tables::CloudAdminStatus, cloud_admin_tables::CloudAdminError> {
    let manager = cloud_admin_manager(&state)?;
    sessions
        .login(&manager, &session_token, &username, &password)
        .await
}

#[tauri::command]
async fn login_cloud_admin(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppStorageState>,
    sessions: tauri::State<'_, cloud_admin_tables::CloudAdminSessions>,
    username: String,
    password: String,
) -> Result<LoginResult, cloud_admin_tables::CloudAdminError> {
    let manager = cloud_admin_manager(&state)?;
    let local = sessions
        .login_from_cloud(&manager, &username, &password)
        .await?;
    trigger_background_menu_pull(&app, &manager, "login_cloud_admin");
    trigger_background_table_pull(&app, &manager, "login_cloud_admin");
    Ok(local)
}

#[tauri::command]
async fn cloud_admin_logout(
    state: tauri::State<'_, AppStorageState>,
    sessions: tauri::State<'_, cloud_admin_tables::CloudAdminSessions>,
    session_token: String,
) -> Result<cloud_admin_tables::CloudAdminStatus, cloud_admin_tables::CloudAdminError> {
    let manager = cloud_admin_manager(&state)?;
    sessions.logout(&manager, &session_token).await
}

#[tauri::command]
async fn cloud_admin_list_tables(
    state: tauri::State<'_, AppStorageState>,
    sessions: tauri::State<'_, cloud_admin_tables::CloudAdminSessions>,
    session_token: String,
) -> Result<Vec<cloud_admin_tables::CloudTable>, cloud_admin_tables::CloudAdminError> {
    let manager = cloud_admin_manager(&state)?;
    sessions.list_tables(&manager, &session_token).await
}

#[tauri::command]
async fn cloud_admin_save_table(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppStorageState>,
    sessions: tauri::State<'_, cloud_admin_tables::CloudAdminSessions>,
    session_token: String,
    table_id: Option<String>,
    input: cloud_admin_tables::CloudTableInput,
) -> Result<cloud_admin_tables::CloudTable, cloud_admin_tables::CloudAdminError> {
    let manager = cloud_admin_manager(&state)?;
    let saved = sessions
        .save_table(&manager, &session_token, table_id.as_deref(), &input)
        .await?;
    // Pull right away so the counter screen sees the new or changed table without waiting.
    trigger_background_table_pull(&app, &manager, "cloud_admin_save_table");
    Ok(saved)
}

#[tauri::command]
async fn cloud_admin_get_loyalty_rule(
    state: tauri::State<'_, AppStorageState>,
    sessions: tauri::State<'_, cloud_admin_tables::CloudAdminSessions>,
    session_token: String,
) -> Result<Option<cloud_admin_tables::CloudLoyaltyRule>, cloud_admin_tables::CloudAdminError> {
    let manager = cloud_admin_manager(&state)?;
    sessions.get_loyalty_rule(&manager, &session_token).await
}

#[tauri::command]
async fn cloud_admin_save_loyalty_rule(
    state: tauri::State<'_, AppStorageState>,
    sessions: tauri::State<'_, cloud_admin_tables::CloudAdminSessions>,
    session_token: String,
    input: cloud_admin_tables::CloudLoyaltyRuleInput,
) -> Result<cloud_admin_tables::CloudLoyaltyRule, cloud_admin_tables::CloudAdminError> {
    let manager = cloud_admin_manager(&state)?;
    let saved = sessions
        .save_loyalty_rule(&manager, &session_token, &input)
        .await?;
    // Refresh this POS's rule cache now so the counter can earn/redeem straight away.
    if let Err(error) = manager.loyalty_refresh_rules_status().await {
        eprintln!("[BREWPOS_LOYALTY] rule refresh after save failed: {error}");
    }
    Ok(saved)
}

#[tauri::command]
async fn cloud_admin_list_loyalty_customers(
    state: tauri::State<'_, AppStorageState>,
    sessions: tauri::State<'_, cloud_admin_tables::CloudAdminSessions>,
    session_token: String,
    query: String,
) -> Result<Vec<cloud_admin_tables::CustomerRow>, cloud_admin_tables::CloudAdminError> {
    let manager = cloud_admin_manager(&state)?;
    sessions
        .list_loyalty_customers(&manager, &session_token, &query)
        .await
}

#[tauri::command]
async fn cloud_admin_get_loyalty_customer(
    state: tauri::State<'_, AppStorageState>,
    sessions: tauri::State<'_, cloud_admin_tables::CloudAdminSessions>,
    session_token: String,
    customer_id: String,
) -> Result<cloud_admin_tables::CustomerDetail, cloud_admin_tables::CloudAdminError> {
    let manager = cloud_admin_manager(&state)?;
    sessions
        .get_loyalty_customer(&manager, &session_token, &customer_id)
        .await
}

#[tauri::command]
async fn cloud_admin_reveal_loyalty_phone(
    state: tauri::State<'_, AppStorageState>,
    sessions: tauri::State<'_, cloud_admin_tables::CloudAdminSessions>,
    session_token: String,
    customer_id: String,
) -> Result<String, cloud_admin_tables::CloudAdminError> {
    let manager = cloud_admin_manager(&state)?;
    sessions
        .reveal_loyalty_phone(&manager, &session_token, &customer_id)
        .await
}

#[tauri::command]
async fn cloud_admin_update_loyalty_customer(
    state: tauri::State<'_, AppStorageState>,
    sessions: tauri::State<'_, cloud_admin_tables::CloudAdminSessions>,
    session_token: String,
    customer_id: String,
    display_name: String,
    phone: String,
) -> Result<cloud_admin_tables::Member, cloud_admin_tables::CloudAdminError> {
    let manager = cloud_admin_manager(&state)?;
    sessions
        .update_loyalty_customer(
            &manager,
            &session_token,
            &customer_id,
            &display_name,
            &phone,
        )
        .await
}

#[tauri::command]
async fn cloud_admin_quick_purchase(
    state: tauri::State<'_, AppStorageState>,
    sessions: tauri::State<'_, cloud_admin_tables::CloudAdminSessions>,
    session_token: String,
    input: serde_json::Value,
) -> Result<serde_json::Value, cloud_admin_tables::CloudAdminError> {
    let manager = cloud_admin_manager(&state)?;
    sessions
        .quick_purchase(&manager, &session_token, &input)
        .await
}

#[tauri::command]
async fn cloud_admin_adjust_loyalty_points(
    state: tauri::State<'_, AppStorageState>,
    sessions: tauri::State<'_, cloud_admin_tables::CloudAdminSessions>,
    session_token: String,
    input: cloud_admin_tables::PointAdjustment,
) -> Result<cloud_admin_tables::AdjustmentResult, cloud_admin_tables::CloudAdminError> {
    let manager = cloud_admin_manager(&state)?;
    sessions
        .adjust_loyalty_points(&manager, &session_token, &input)
        .await
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let storage_state = initialize_storage_for_app(app.handle());
            if let Some(manager) = storage_state.manager.clone() {
                cup_printing::start(manager, brewpos_documents_dir(app.handle(), "TemLy"));
            }
            app.manage(storage_state);
            app.manage(cloud_admin_tables::CloudAdminSessions::default());
            let backup_app = app.handle().clone();
            std::thread::spawn(move || loop {
                if let Some(manager) = &backup_app.state::<AppStorageState>().manager {
                    match manager.run_scheduled_backup_if_due() {
                        Ok(Some(_)) => {
                            if let Err(error) =
                                tauri::async_runtime::block_on(manager.run_cloud_backup_cycle())
                            {
                                eprintln!(
                                    "[BREWPOS_BACKUP] cloud upload after scheduled backup failed: {error}"
                                );
                            }
                        }
                        Ok(None) => {}
                        Err(error) => eprintln!("[BREWPOS_BACKUP] scheduled backup failed: {error}"),
                    }
                }
                std::thread::sleep(std::time::Duration::from_secs(3600));
            });
            let sync_app = app.handle().clone();
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_secs(5));
                loop {
                    if let Some(manager) = sync_app.state::<AppStorageState>().manager.clone() {
                        if let Err(error) =
                            tauri::async_runtime::block_on(manager.run_cloud_sync_cycle(true))
                        {
                            eprintln!("[BREWPOS_CLOUD_SYNC] periodic 60s sync failed: {error}");
                        }
                        if let Err(error) =
                            tauri::async_runtime::block_on(manager.run_cloud_backup_cycle())
                        {
                            eprintln!("[BREWPOS_BACKUP] periodic cloud upload failed: {error}");
                        }
                        match tauri::async_runtime::block_on(manager.run_menu_pull_cycle()) {
                            Ok(Some(outcome)) => {
                                let _ = sync_app.emit(MENU_CACHE_UPDATED_EVENT, &outcome.status);
                            }
                            Ok(None) => {}
                            Err(error) => {
                                eprintln!(
                                    "[BREWPOS_MENU_PULL] periodic 60s menu pull failed: {error}"
                                );
                            }
                        }
                        match tauri::async_runtime::block_on(manager.run_table_pull_cycle()) {
                            Ok(Some(outcome)) => {
                                let _ = sync_app.emit(TABLES_CACHE_UPDATED_EVENT, &outcome.status);
                            }
                            Ok(None) => {}
                            Err(error) => {
                                eprintln!(
                                    "[BREWPOS_TABLE_PULL] periodic 60s table pull failed: {error}"
                                );
                            }
                        }
                    }
                    std::thread::sleep(std::time::Duration::from_secs(60));
                }
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_app_info,
            cloud_admin_status,
            cloud_admin_login,
            login_cloud_admin,
            cloud_admin_logout,
            cloud_admin_list_tables,
            cloud_admin_save_table,
            cloud_admin_get_loyalty_rule,
            cloud_admin_save_loyalty_rule,
            cloud_admin_list_loyalty_customers,
            cloud_admin_get_loyalty_customer,
            cloud_admin_reveal_loyalty_phone,
            cloud_admin_update_loyalty_customer,
            cloud_admin_quick_purchase,
            cloud_admin_adjust_loyalty_points,
            auth_status,
            bootstrap_admin,
            login_staff,
            logout_staff,
            create_staff_account,
            list_login_accounts,
            list_staff_accounts,
            reset_staff_pin,
            set_staff_active,
            delete_staff_account,
            list_print_jobs,
            get_receipt_preview,
            request_receipt_reprint,
            list_windows_printers,
            dispatch_print_job_to_printer,
            get_table_cache_status,
            cup_printing::label_output_setting,
            cup_printing::set_label_output,
            cup_printing::reprint_cup_label,
            cup_printing::export_cup_label_pdf,
            list_label_print_jobs,
            mark_label_job_previewed,
            get_storage_diagnostics,
            get_backup_health,
            configure_backup_destination,
            run_backup_now,
            list_local_backups,
            pick_backup_directory,
            pick_backup_file,
            restore_backup_preview,
            export_encrypted_backup,
            preview_encrypted_backup_restore,
            get_backup_encryption_status,
            arm_backup_encryption,
            disarm_backup_encryption,
            get_catalog_snapshot,
            create_catalog_product,
            update_catalog_product,
            get_menu_cache_status,
            get_product_by_id,
            save_draft_or_open_order,
            list_unpaid_orders,
            cancel_unpaid_order,
            get_order_detail,
            confirm_cash_payment,
            confirm_qr_payment,
            get_sepay_status,
            configure_sepay,
            test_sepay_connection,
            verify_sepay_qr_payment,
            get_payos_status,
            configure_payos,
            test_payos_connection,
            create_payos_qr_link,
            verify_payos_qr_payment,
            open_bank_portal_url,
            get_store_settings,
            save_store_settings,
            get_launch_at_startup_status,
            set_launch_at_startup,
            get_workspace_ops_data,
            save_workspace_ops_data,
            apply_recipe_stock_consumption,
            fetch_demo_sheet_tabs,
            get_demo_sheet_snapshot,
            save_demo_sheet_snapshot,
            open_demo_sheet_in_browser,
            get_cloud_sync_indicator,
            get_cloud_sync_status,
            configure_cloud_sync,
            run_cloud_sync_now,
            refund_payment,
            loyalty_get_rules,
            loyalty_lookup_customer,
            loyalty_create_customer,
            loyalty_attach_customer,
            loyalty_set_redeem,
            loyalty_member_card,
            loyalty_refresh_customer,
            loyalty_sync_status,
            loyalty_cancel_zero_total_order,
            get_sales_history,
            get_shift_opening_context,
            approve_shift_review,
            export_receipt_pdf,
            export_document_pdf,
            open_cash_shift,
            handover_cash_shift,
            get_open_cash_shift,
            record_cash_movement,
            close_cash_shift
        ])
        .run(tauri::generate_context!())
        .expect("error while running BrewPOS Terminal");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn app_info_matches_bp02_contract() {
        let info = AppInfo::current();
        assert_eq!(info.product_name, "BrewPOS");
        assert_eq!(info.application_name, "BrewPOS Terminal");
        assert_eq!(info.version, "0.1.0");
        assert_eq!(info.build_stage, "Development Build");
        assert!(!info.host_os.is_empty());
    }
}
