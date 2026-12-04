# BrewPOS Persistent Draft & Open Orders (`BP-10`)

- **Bước lộ trình:** `BP-10` — Draft & Open Orders (Phase 2 — Offline Financial POS)
- **Migration nền tảng:** `v003` — `003_draft_and_open_orders` trong [migrations.rs](file:///Users/minhhuy/quanLyCofffee/apps/pos-desktop/src-tauri/src/storage/migrations.rs) (`LATEST_SCHEMA_VERSION = 3`)
- **Modules liên quan:** [orders.rs](file:///Users/minhhuy/quanLyCofffee/apps/pos-desktop/src-tauri/src/storage/orders.rs), [lib.rs](file:///Users/minhhuy/quanLyCofffee/apps/pos-desktop/src-tauri/src/lib.rs), [orderService.ts](file:///Users/minhhuy/quanLyCofffee/apps/pos-desktop/src/data/orders/orderService.ts), [UnpaidOrdersDialog.tsx](file:///Users/minhhuy/quanLyCofffee/apps/pos-desktop/src/components/pos/UnpaidOrdersDialog.tsx), [OrderPanel.tsx](file:///Users/minhhuy/quanLyCofffee/apps/pos-desktop/src/components/pos/OrderPanel.tsx), [POSShellPage.tsx](file:///Users/minhhuy/quanLyCofffee/apps/pos-desktop/src/pages/POSShellPage.tsx)

---

## 1. Schema SQLite (`v003_draft_and_open_orders`, `STRICT` tables)

| Bảng | Các cột & Ràng buộc chính | Quan hệ & Index |
| --- | --- | --- |
| `orders` | `order_id TEXT PRIMARY KEY`, `order_code TEXT UNIQUE NOT NULL` (`ORD-0001`..), `status` (`CHECK IN ('DRAFT','OPEN','PAYMENT_PENDING','PAID','CANCELLED','REFUNDED')`), `revision INTEGER >= 1`, `currency = 'VND'`, `line_count >= 0`, `total_quantity >= 0`, `subtotal_vnd >= 0`, `discount_vnd >= 0 AND <= subtotal_vnd`, `total_vnd = subtotal_vnd - discount_vnd`, `note`, `client_save_key TEXT UNIQUE`, `created_at`, `updated_at` | `idx_orders_status_updated` |
| `order_lines` | `order_line_id TEXT PRIMARY KEY`, `order_id` (`ON DELETE CASCADE`), `line_seq >= 1`, `product_id`, `product_name_snapshot`, `image_src_snapshot`, `base_price_snapshot_vnd > 0`, `size_id_snapshot`, `size_label_snapshot`, `size_adjustment_snapshot_vnd >= 0`, `modifier_total_snapshot_vnd >= 0`, `unit_price_snapshot_vnd = base + size + modifier`, `quantity 1..999`, `line_total_vnd = unit * quantity`, `note` (`<= 120` chars), `configuration_key`, `UNIQUE(order_id, line_seq)` | `idx_order_lines_order_id` |
| `order_line_modifiers` | `order_line_modifier_id TEXT PRIMARY KEY`, `order_line_id` (`ON DELETE CASCADE`), `modifier_seq >= 1`, `modifier_id`, `group_id`, `name_snapshot`, `price_snapshot_vnd >= 0`, `quantity >= 1`, `origin`, `UNIQUE(order_line_id, modifier_seq)` | `idx_order_line_modifiers_line_id` |

---

## 2. Cơ chế Bảo toàn Snapshot Giá & Chống Trùng / Mất Dữ liệu

1. **Snapshot bất biến (`TC-BP10-02`):** `order_lines` và `order_line_modifiers` lưu trực tiếp tên món, giá gốc, phụ thu size, giá từng modifier và ghi chú tại thời điểm tạo/lưu đơn. Khi catalog đổi giá (`30.000 ₫ → 35.000 ₫`), đơn đã lưu đọc lại vẫn giữ nguyên `30.000 ₫`.
2. **Idempotent Create (`client_save_key`):** Bấm lưu lặp cùng payload cho đơn chưa tạo trên SQLite dùng cùng key sẽ trả về đơn đã tạo mà không sinh đơn trùng. Cùng key nhưng payload đã đổi bị từ chối để không âm thầm bỏ thay đổi; UI giữ payload ban đầu khi cần retry sau lỗi phản hồi và giữ chỉnh sửa mới trong giỏ để lưu tiếp.
3. **Optimistic Locking (`revision`):** Mọi cập nhật đơn hiện có bắt buộc gửi `expected_revision`; thiếu revision bị từ chối, revision không khớp trả `StorageError::RevisionConflict`, không âm thầm ghi đè.
4. **Transaction nguyên tử:** Toàn bộ ghi header + lines + modifiers + cập nhật `order_code_seq` chạy trong `TransactionBehavior::Immediate`; lỗi validation hoặc constraint rollback 100%, không để lại line/modifier mồ côi (`ON DELETE CASCADE` với `PRAGMA foreign_keys = ON`).
5. **State Machine (`TC-BP10-03`):** Các chuyển đổi nghiệp vụ theo `docs/BUSINESS_RULES.md` §2.2; từ BP-11, trạng thái `PAID` chỉ được tạo qua giao dịch tài chính nguyên tử, còn `REFUNDED` bị khóa tới khi có dịch vụ hoàn tiền và ledger bù trừ. Các chuyển đổi ngược bị chặn; đơn đã `PAID` và snapshot dòng món/modifier không thể sửa.

---

## 3. Tauri IPC & UI POS

- **3 Tauri Commands giới hạn cho `BP-10`:** `save_draft_or_open_order`, `list_unpaid_orders`, `get_order_detail` (100% parameterized SQL trong Rust; không mở raw SQL, không mở Payment/Ledger).
- **UI POS (`OrderPanel` + `UnpaidOrdersDialog`):**
  - Phân biệt rõ trạng thái: `Đơn nháp`, `Chưa lưu`, `Đã lưu · OPEN`, `Chưa lưu thay đổi`.
  - Nút **`Lưu đơn`** (trạng thái `Đang lưu...`), **`Đơn chờ (N)`**, **`Đơn mới`**, và hộp thoại cảnh báo khi có thay đổi chưa lưu trước khi chuyển đơn khác.
  - Khi lưu lỗi: hiển thị thông báo lỗi rõ ràng và **giữ nguyên toàn bộ món trong giỏ** để thử lại.
  - Thanh toán vẫn giữ ở chế độ **`Checkout · DEMO`** (chờ `BP-11`).
