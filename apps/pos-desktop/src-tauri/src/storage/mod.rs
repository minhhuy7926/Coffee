pub mod auth;
pub mod backup;
pub mod catalog;
pub mod catalog_seed;
pub mod cloud_backup;
pub mod cloud_sync_config;
pub mod config;
pub mod demochitieu;
pub mod diagnostics;
pub mod encrypted_backup;
pub mod error;
mod label_dispatch;
pub mod labels;
pub mod loyalty;
pub mod menu_cache;
pub mod migrations;
pub mod orders;
pub mod payments;
pub mod payos;
pub mod printing;
pub mod recipe_stock;
pub mod refunds;
pub mod repository;
pub mod sepay;
pub mod shifts;
pub mod sync;
pub mod tables;
pub mod workspace;

#[cfg(test)]
mod tests;

pub use auth::{
    BootstrapAdminInput, CreateStaffInput, DeleteStaffInput, LoginInput, LoginResult,
    ResetStaffPinInput, SessionIdentity, SetStaffActiveInput, StaffAccountSummary,
};
pub use backup::{
    BackupEncryptionStatus, BackupEntrySummary, BackupHealth, BackupManifest,
    EncryptedRestorePreview, RestorePreview,
};
pub use catalog::{
    CatalogCategory, CatalogProduct, CatalogSnapshot, CatalogState, CatalogVariant,
    CreateProductInput, UpdateProductInput, MAX_CATALOG_PRICE_VND,
};
pub use catalog_seed::{
    ensure_initial_catalog_seeded, is_safe_product_image_path, is_safe_relative_image_path,
    seed_catalog_from_json, SeedOutcome, CATALOG_SEEDED_AT_KEY, CATALOG_SEED_SOURCE_KEY,
    CATALOG_SEED_SOURCE_PHOTODATA, CATALOG_SEED_STATE_EXISTING_PRESERVED, CATALOG_SEED_STATE_KEY,
    CATALOG_SEED_STATE_SEEDED, CATALOG_SEED_VERSION_KEY, PHOTODATA_MANIFEST_JSON,
};
pub use cloud_sync_config::{
    CloudSyncIndicator, CloudSyncNowOutcome, CloudSyncStatus, ConfigureCloudSyncInput,
    ShiftSyncSummaryResult,
};
pub use config::{
    resolve_app_db_path, StorageConfig, DEFAULT_BUSY_TIMEOUT_MS, DEFAULT_DB_FILENAME,
    TEST_DB_PATH_ENV,
};
pub use demochitieu::{
    fetch_demo_sheet_csv_bundle, RawDemoSheetCsvBundle, DEMO_SHEET_ID, DEMO_SHEET_URL,
};
pub use diagnostics::{apply_and_verify_pragmas, run_integrity_diagnostics, IntegrityReport};
pub use encrypted_backup::EncryptedBackupArtifact;
pub use error::StorageError;
pub use labels::{
    LabelPrintJob, LabelSnapshotPayload, LABEL_HEIGHT_MM, LABEL_STATUS_ERROR,
    LABEL_STATUS_PENDING_PREVIEW, LABEL_STATUS_PREVIEWED, LABEL_WIDTH_MM,
};
pub use menu_cache::{MenuCacheStatus, MenuPullCycleOutcome};
pub use migrations::{run_migrations, LATEST_SCHEMA_VERSION, MIGRATIONS};
pub use orders::{
    validate_order_transition, OrderDetail, OrderLineDetail, OrderLineModifierDetail, OrderStatus,
    OrderSummary, PaidOrderRecord, SalesHistorySummary, SaveOrderInput, SaveOrderLineInput,
    SaveOrderModifierInput,
};
pub use payments::{ConfirmCashPaymentInput, ConfirmCashPaymentResult};
pub use payos::{
    ConfigurePayosInput, CreatePayosQrInput, PayosConfigStatus, PayosConnectionTestResult,
    PayosQrPaymentLink, VerifyPayosQrInput, VerifyPayosQrResult, PAYOS_PAYMENT_REQUESTS_ENDPOINT,
};
pub use printing::{
    list_system_printers, PrintJob, PrinterPort, ReprintInput, SystemPrinterInfo,
    WindowsSpoolerPrinter,
};
pub use refunds::{RefundPaymentInput, RefundPaymentResult};
pub use repository::{StorageManager, StorageProbeRecord};
pub use sepay::{
    ConfigureSepayInput, SepayConfigStatus, SepayConnectionTestResult, VerifySepayQrInput,
    VerifySepayQrResult, SEPAY_TRANSACTIONS_ENDPOINT,
};
pub use shifts::{
    CashShift, CashShiftHandover, CloseCashShiftInput, HandoverCashShiftInput,
    LastClosedShiftReference, OpenCashShiftInput, RecordCashMovementInput, ShiftOpeningContext,
    ShiftSummary,
};
pub use sync::{OutboxEvent, SyncRunResult};
pub use tables::{DiningTable, TableCacheStatus, TablePullCycleOutcome};
pub use workspace::{SaveWorkspaceOpsInput, StoreSettingsRecord, WorkspaceOpsSnapshot};
