# BrewPOS Local SQLite Storage Architecture (`BP-08`)

- **Bước lộ trình:** `BP-08` — SQLite Migrations, Durable Local Storage & Rust Storage Boundary (Phase 2 — Offline Financial POS)
- **Tầng chịu trách nhiệm:** Rust Backend (`apps/pos-desktop/src-tauri/src/storage/`). Frontend React/WebView **tuyệt đối không** truy cập trực tiếp SQLite hoặc chạy SQL thô.

---

## 1. Database Path & OS Compatibility

- **Resolver:** `resolve_app_db_path(app)` tại [config.rs](file:///Users/minhhuy/quanLyCofffee/apps/pos-desktop/src-tauri/src/storage/config.rs) sử dụng `app.path().app_data_dir()` chuẩn Tauri 2 để nối tệp **`brewpos.sqlite`**:
  - **macOS (`MACOS_DEV`):** `~/Library/Application Support/com.brewpos.terminal/brewpos.sqlite`.
  - **Windows 10/11 x64 (`WINDOWS_REAL` — target chính):** `%LOCALAPPDATA%\com.brewpos.terminal\brewpos.sqlite` hoặc `%APPDATA%\com.brewpos.terminal\brewpos.sqlite` theo `app_data_dir()` của Tauri 2 (không nằm trong `src/`, `public/`, `dist/`, thư mục cài đặt ứng dụng hay repository Git, không bị ghi đè khi rebuild frontend hoặc nâng cấp ứng dụng).
  - **Kiểm thử cách ly:** Biến môi trường `BREWPOS_TEST_DB_PATH` chỉ dành cho bộ harness kiểm thử/chẩn đoán (tests dùng `tempfile::TempDir`, không bao giờ chạm database người dùng).

---

## 2. Thư viện SQLite Rust (`rusqlite` bundled)

- **Lựa chọn:** `rusqlite = { version = "0.32", features = ["bundled"] }` (`libsqlite3-sys v0.30.1` — SQLite `3.46.0` đóng gói tĩnh).
- **Lý do:**
  - Tự đóng gói mã nguồn C SQLite (giấy phép MIT / Public Domain), loại bỏ phụ thuộc DLL/hệ điều hành khác nhau giữa macOS Apple Silicon (`MACOS_DEV`) và Windows 10/11 x64 (`WINDOWS_CI` / `WINDOWS_REAL`).
  - Hỗ trợ đầy đủ prepared statements, parameter binding 100%, `STRICT` tables, `TransactionBehavior::Immediate`, và không kéo theo ORM nặng hay Cloud SDK.

---

## 3. Connection Lifecycle ([repository.rs](file:///Users/minhhuy/quanLyCofffee/apps/pos-desktop/src-tauri/src/storage/repository.rs) & [lib.rs](file:///Users/minhhuy/quanLyCofffee/apps/pos-desktop/src-tauri/src/lib.rs))

1. Resolve `db_path` qua `resolve_app_db_path(app)`.
2. Tạo thư mục cha nếu chưa tồn tại (`std::fs::create_dir_all`), thất bại trả `StorageError::DirectoryCreation`.
3. Mở kết nối SQLite (`Connection::open`), thất bại trả `StorageError::OpenDatabase`. **Không** tự chuyển sang `:memory:` hay tạo file thay thế nếu file cũ không mở được.
4. Thực thi & xác minh lại toàn bộ PRAGMA an toàn (`apply_and_verify_pragmas`).
5. Chạy versioned migrations trong transaction (`run_migrations`).
6. Chạy chẩn đoán toàn vẹn `PRAGMA integrity_check` & `PRAGMA foreign_key_check`.
7. Ghi nhận `AppStorageState` vào Tauri managed state; khi đóng ứng dụng, `Mutex<Connection>` drop an toàn.

---

## 4. WAL, FULL Synchronous, Foreign Keys & Busy Timeout ([diagnostics.rs](file:///Users/minhhuy/quanLyCofffee/apps/pos-desktop/src-tauri/src/storage/diagnostics.rs))

- Thực thi và **đọc ngược lại trực tiếp từ SQLite** để xác nhận không bị âm thầm bỏ qua:
  - `PRAGMA journal_mode = WAL;` → xác minh chuỗi trả về `'wal'`.
  - `PRAGMA synchronous = FULL;` → xác minh giá trị số `2` (`FULL`).
  - `PRAGMA foreign_keys = ON;` → xác minh giá trị số `1` (`ON`).
  - `PRAGMA busy_timeout = 5000;` → xác minh giá trị số `5000` (`ms`).
- Nếu bất kỳ giá trị nào sai lệch → trả ngay `StorageError::PragmaVerificationFailed` và không cho tầng lưu trữ hoạt động.

---

## 5. Repository Architecture, Tauri Boundary & Security

- **Module tách biệt:** `storage/{config.rs, error.rs, diagnostics.rs, migrations.rs, repository.rs, mod.rs, tests.rs}`.
- **100% Parameterized Queries:** toàn bộ đọc/ghi trong `StorageManager` dùng tham số `?1, ?2, ...`, tuyệt đối không nối chuỗi input vào SQL.
- **Least-privilege Tauri Boundary:** [capabilities/default.json](file:///Users/minhhuy/quanLyCofffee/apps/pos-desktop/src-tauri/capabilities/default.json) chỉ giữ `"core:default"`. Command mở thêm duy nhất là `get_storage_diagnostics` (chỉ đọc chẩn đoán không nhạy cảm). Không có `executeSql`, không cấp plugin SQL hay quyền filesystem tùy ý cho WebView.

---

## 6. Fail-Safe Error Handling & Integrity Diagnostics

- Phân loại lỗi rõ trong [error.rs](file:///Users/minhhuy/quanLyCofffee/apps/pos-desktop/src-tauri/src/storage/error.rs): `DirectoryCreation`, `OpenDatabase`, `PragmaVerificationFailed`, `MigrationFailed`, `ChecksumMismatch`, `UnsupportedSchemaVersion`, `IntegrityCheckFailed`, `ConstraintViolation`, `QueryFailed`, `NotFound`, `LockPoisoned`.
- `run_integrity_diagnostics` kiểm tra `PRAGMA integrity_check` (`== "ok"`) và `PRAGMA foreign_key_check` (`0` vi phạm), trả về `IntegrityReport` (chỉ gồm đường dẫn DB, phiên bản SQLite, schema version, đếm migration, thông số PRAGMA và kết quả integrity — không chứa secret hay dữ liệu nhạy cảm).
- Nếu SQLite lỗi khi khởi động (`init_error`), `get_storage_diagnostics` trả `available: false` kèm lỗi rõ ràng; **không** giả lập trạng thái healthy.

---

## 7. Persistence Test, Windows Compatibility & Giới hạn

- **Offline 100%:** hoạt động hoàn toàn cục bộ, không cần Internet, Cloudflare D1/R2 hay Payment Provider.
- **Kết quả kiểm thử `MACOS_DEV`:** `8/8` Rust unit/integration tests PASS + kiểm thử restart thật 2 lần chạy `brewpos-terminal` (`TC-BP08-03`) PASS.
- **Giới hạn chưa kiểm chứng:** `WINDOWS_CI` và `WINDOWS_REAL` giữ trạng thái **`UNVERIFIED`** (cần chạy trên Windows 10/11 thật trước khi phát hành). Chưa có backup/restore scheduler (`BP-27`).
