# BrewPOS SQLite Versioned Migrations (`BP-08`)

- **Module nguồn:** [migrations.rs](file:///Users/minhhuy/quanLyCofffee/apps/pos-desktop/src-tauri/src/storage/migrations.rs)
- **Phiên bản hiện tại (`LATEST_SCHEMA_VERSION`):** `1`

---

## 1. Cơ chế quản lý phiên bản & Kiểm tra toàn vẹn Migration

- **Nguồn sự thật thống nhất:** mọi bản nâng cấp được ghi đồng thời vào bảng `schema_migrations(version, name, checksum, applied_at)` và đồng bộ với `PRAGMA user_version`.
- **Phát hiện chỉnh sửa bất thường (`ChecksumMismatch`):** mỗi `MigrationSpec` được băm tất định `128-bit` (dual-pass FNV-1a trong `compute_migration_checksum`). Mỗi lần mở DB, hệ thống kiểm tra checksum của mọi phiên bản đã áp dụng trong `schema_migrations` khớp với binary hiện tại.
- **Idempotency (`TC-BP08-01`):** các migration đã có trong `schema_migrations` được bỏ qua nguyên vẹn — tuyệt đối không `DROP TABLE`, không reset DB, không nhân bản dữ liệu khi mở lại app.
- **Từ chối downgrade (`UnsupportedSchemaVersion`):** nếu `PRAGMA user_version > max_supported` hoặc có bản ghi trong `schema_migrations` có `version > max_supported`, trả ngay `StorageError::UnsupportedSchemaVersion` và giữ nguyên database gốc trên đĩa (không tự hạ cấp hay ghi đè).
- **An toàn khi lỗi (`MigrationFailed`):** mỗi migration chạy trọn trong `TransactionBehavior::Immediate`; nếu có lỗi SQL hoặc lỗi cập nhật `user_version`, transaction tự rollback hoàn toàn, không nâng `user_version` và không chèn dòng vào `schema_migrations`.

---

## 2. Danh sách Migrations & Schema Nền (`v001`)

| Version | Name | Các bảng & Ràng buộc dữ liệu |
| --- | --- | --- |
| `1` | `001_initial_storage_foundation` | `app_metadata` (`PRIMARY KEY`, `NOT NULL`, `CHECK(length(trim(meta_key)) > 0)`), `storage_probes` (`PRIMARY KEY`, `NOT NULL`, `CHECK`), `storage_probe_events` (`PRIMARY KEY`, `FOREIGN KEY(probe_id) REFERENCES storage_probes(probe_id) ON DELETE RESTRICT`, `UNIQUE(probe_id, sequence_no)`, `CHECK(sequence_no >= 1)`, `CHECK(amount_vnd >= 0)` dạng `INTEGER` — **không dùng `REAL`/`FLOAT`**, `CHECK(status IN ('RECORDED', 'VERIFIED'))`, `STRICT` tables, index `idx_storage_probe_events_probe_id`). |

- **Tuân thủ phạm vi `BP-08`:** chưa seed dữ liệu sản phẩm Photodata vào SQLite (`BP-09`), chưa tạo đơn hàng thật (`BP-10`), chưa ghi Payment / Financial Ledger / Outbox / PrintJob (`BP-11`).

---

## 3. Điều kiện tiên quyết trước các Migrations Nghiệp vụ & Tài chính tương lai (`BP-09`..`BP-14`)

Trước khi bổ sung các migration `v002+` cho catalog, order, payment, ledger và outbox ở các bước sau, các nguyên tắc bất biến đã chốt từ `BP-01` phải được giữ nguyên:
- Snapshot tên/giá/tùy chọn vào `order_items` (`INTEGER VND`).
- Thanh toán tiền mặt nguyên tử (`Order` + `Payment` + `FinancialEvent` + `SyncOutbox` + `PrintJob` trong 1 transaction `COMMIT` thành công trước khi báo `PAID`).
- Bảng ledger append-only bất biến (không `UPDATE`/`DELETE` sự kiện tài chính; hoàn tiền bằng sự kiện bù trừ).
- Các chính sách kinh doanh còn `PENDING_OWNER_DECISION` (Payment Provider QR, bảng size/topping, danh sách vị kem, chính sách giảm giá `STAFF`, mẫu hóa đơn nhiệt) vẫn chờ chủ dự án phê duyệt ở đúng các bước tương ứng.
