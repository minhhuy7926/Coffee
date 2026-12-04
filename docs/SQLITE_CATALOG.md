# BrewPOS SQLite Persisted Product Catalog & Safe Initial Seed (`BP-09`)

- **Bước lộ trình:** `BP-09` — Persisted Product Catalog & Safe Initial Seed (Phase 2 — Offline Financial POS)
- **Migration nền tảng:** `v002` — `002_product_catalog` trong [migrations.rs](file:///Users/minhhuy/quanLyCofffee/apps/pos-desktop/src-tauri/src/storage/migrations.rs) (`LATEST_SCHEMA_VERSION = 2`)
- **Modules liên quan:** [catalog_seed.rs](file:///Users/minhhuy/quanLyCofffee/apps/pos-desktop/src-tauri/src/storage/catalog_seed.rs), [catalog.rs](file:///Users/minhhuy/quanLyCofffee/apps/pos-desktop/src-tauri/src/storage/catalog.rs), [lib.rs](file:///Users/minhhuy/quanLyCofffee/apps/pos-desktop/src-tauri/src/lib.rs), [catalogService.ts](file:///Users/minhhuy/quanLyCofffee/apps/pos-desktop/src/data/menu/catalogService.ts), [POSShellPage.tsx](file:///Users/minhhuy/quanLyCofffee/apps/pos-desktop/src/pages/POSShellPage.tsx)

---

## 1. Schema Bảng Catalog (`v002_product_catalog`, `STRICT` tables)

| Bảng | Các cột & Ràng buộc chính | Index |
| --- | --- | --- |
| `product_categories` | `category_id TEXT PRIMARY KEY NOT NULL CHECK(length(trim(category_id)) > 0)`, `name TEXT NOT NULL UNIQUE CHECK(length(trim(name)) > 0)`, `sort_order INTEGER NOT NULL DEFAULT 0 CHECK(sort_order >= 0)`, `is_active INTEGER NOT NULL DEFAULT 1 CHECK(is_active IN (0, 1))`, `created_at`, `updated_at` | `idx_product_categories_active_sort` |
| `products` | `product_id TEXT PRIMARY KEY NOT NULL CHECK(length(trim(product_id)) > 0)`, `category_id TEXT NOT NULL REFERENCES product_categories(category_id) ON DELETE RESTRICT`, `name TEXT NOT NULL CHECK(length(trim(name)) > 0)`, `base_price_vnd INTEGER NOT NULL CHECK(base_price_vnd > 0 AND base_price_vnd <= 1000000000)` (**100% `INTEGER` VND, không dùng `REAL`/`FLOAT`**), `currency TEXT NOT NULL DEFAULT 'VND' CHECK(currency = 'VND')`, `image_path TEXT NOT NULL CHECK(length(trim(image_path)) > 0)`, `image_width INTEGER NOT NULL DEFAULT 640 CHECK(image_width > 0)`, `image_height INTEGER NOT NULL DEFAULT 640 CHECK(image_height > 0)`, `image_source TEXT NOT NULL DEFAULT ''`, `ai_generated INTEGER NOT NULL DEFAULT 0 CHECK(ai_generated IN (0, 1))`, `is_active INTEGER NOT NULL DEFAULT 1 CHECK(is_active IN (0, 1))`, `is_available INTEGER NOT NULL DEFAULT 1 CHECK(is_available IN (0, 1))`, `sort_order INTEGER NOT NULL DEFAULT 0 CHECK(sort_order >= 0)`, `created_at`, `updated_at` | `idx_products_category_id`, `idx_products_active_sort` |

- `MIGRATION_001_SQL` của `BP-08` giữ nguyên 100% không sửa đổi (bảo toàn checksum).

---

## 2. Cơ chế Initial Seed An Toàn (`catalog_seed.rs`)

- **Nguồn dữ liệu nhúng:** [photodata/manifest.json](file:///Users/minhhuy/quanLyCofffee/photodata/manifest.json) (`10` danh mục, `55` sản phẩm, `55` ảnh tương ứng, tiền tệ `VND` dạng số nguyên). Tệp nguồn Photodata gốc **không bị chỉnh sửa**.
- **Điều kiện chạy seed (chỉ chạy đúng 1 lần khi DB mới hoàn toàn):**
  1. Kiểm tra `app_metadata` khóa `catalog_seed_state`. Nếu đã tồn tại (`'seeded'` hoặc `'existing_data_preserved'`) → **dừng ngay (`AlreadyInitialized`)**, kể cả khi người dùng/Admin đã xóa hết sản phẩm về `0` dòng.
  2. Nếu chưa có khóa `catalog_seed_state`, đếm số dòng hiện có trong `product_categories` và `products`. Nếu đã có `> 0` bản ghi → ghi `catalog_seed_state = 'existing_data_preserved'` và **không seed đè (`PreservedExistingData`)**.
  3. Chỉ khi cả hai bảng đều có `0` dòng và chưa có cờ khởi tạo → chạy `INSERT INTO` (tuyệt đối **không dùng `INSERT OR REPLACE`**) toàn bộ 10 danh mục + 55 sản phẩm + metadata (`catalog_seed_state`, `catalog_seed_version`, `catalog_seed_source`, `catalog_seeded_at`) trong **1 `TransactionBehavior::Immediate` nguyên tử**. Nếu validation hoặc `INSERT` lỗi → **rollback 100%**.

---

## 3. Repository Layer & Bảo mật Boundary (`catalog.rs` & `lib.rs`)

- **Các phương thức Rust `StorageManager` (100% Parameterized SQL + Validation):**
  - `list_categories(include_inactive)`
  - `list_products(include_inactive)`
  - `get_product_by_id(product_id)`
  - `create_product(CreateProductInput)` — chỉ gọi được từ Rust test harness / nội bộ, **không expose cho UI thu ngân**.
  - `update_product(UpdateProductInput)` — chỉ gọi được từ Rust test harness / nội bộ, **không expose cho UI thu ngân**.
  - `read_catalog_state()` & `get_catalog_snapshot()`
- **Tauri IPC mở cho Frontend (chỉ đọc):**
  - `get_catalog_snapshot`
  - `get_product_by_id`
  - Giữ [capabilities/default.json](file:///Users/minhhuy/quanLyCofffee/apps/pos-desktop/src-tauri/capabilities/default.json) ở mức `["core:default"]`; tuyệt đối không mở raw SQL hay command ghi menu cho POS UI khi chưa có RBAC (`BP-13` / `BP-22`).

---

## 4. Kết nối React UI, Giá Snapshot & Availability DEMO

- **Không fallback im lặng (`catalogService.ts`):** `loadCatalogFromSqlite()` gọi `invoke('get_catalog_snapshot')` qua Tauri IPC. Khi Tauri runtime không khả dụng hoặc SQLite lỗi, UI hiển thị rõ hộp báo lỗi `"Không thể đọc thực đơn từ SQLite"` + nút `"Thử tải lại từ SQLite"`, **tuyệt đối không âm thầm dùng dữ liệu Photodata tĩnh**.
- **Bảo toàn CartLine Price Snapshot:** Giỏ hàng lưu `basePriceVnd` tại thời điểm chọn món (`addCartItem`). Khi catalog SQLite cập nhật giá và tải lại, các dòng đang nằm trong giỏ hàng giữ nguyên đơn giá snapshot cũ, không tự đổi tiền âm thầm.
- **Tách biệt Availability SQLite và Fixture DEMO `BP-05`:** Toàn bộ 55 món seed ban đầu vào SQLite có `is_available = 1`. Ba món hết hàng mô phỏng của `BP-05` (`coffee_03`, `matcha_05`, `snack_09`) vẫn giữ tách biệt tại [demoAvailability.ts](file:///Users/minhhuy/quanLyCofffee/apps/pos-desktop/src/data/menu/demoAvailability.ts) và chưa tự tạo chính sách tồn kho thật.
- **Checkout giữ chế độ DEMO:** Không lưu đơn hàng thật (`BP-10`), không thanh toán/ledger/outbox thật (`BP-11`).
