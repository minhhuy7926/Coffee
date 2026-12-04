# BrewPOS Menu Import & Asset Audit (`BP-04`)

- **Nguồn dữ liệu gốc (không chỉnh sửa):** [photodata/manifest.json](file:///Users/minhhuy/quanLyCofffee/photodata/manifest.json), [photodata/menu.csv](file:///Users/minhhuy/quanLyCofffee/photodata/menu.csv), thư mục `photodata/images/`
- **Bản sao runtime phục vụ Vite / Tauri:** `apps/pos-desktop/public/photodata/` và [photodata.manifest.json](file:///Users/minhhuy/quanLyCofffee/apps/pos-desktop/src/data/menu/photodata.manifest.json)
- **Tầng đọc & kiểm tra dữ liệu tách biệt:** [src/data/menu/](file:///Users/minhhuy/quanLyCofffee/apps/pos-desktop/src/data/menu/index.ts)

---

## 1. Kết quả đối chiếu toàn bộ dữ liệu

| Hạng mục kiểm tra | Kết quả thực tế | Trạng thái |
| --- | --- | --- |
| Tổng số danh mục | `10` danh mục (`coffee`, `matcha`, `fruit_tea`, `yogurt`, `milk_tea`, `juice`, `smoothie`, `ice_cream`, `topping`, `snack`) | Đạt |
| Tổng số sản phẩm | `55` món (khớp `manifest.item_count = 55` và 55 dòng dữ liệu trong `menu.csv`) | Đạt |
| Tổng số ảnh JPEG | `55` tệp `.jpg` tại cả `photodata/images/` và `apps/pos-desktop/public/photodata/images/` (`dist/photodata/images/` cũng có đủ 55 tệp sau `npm run build`) | Đạt |
| Kích thước ảnh gốc | `640×640` (tỷ lệ `1:1`) cho toàn bộ 55/55 ảnh | Đạt |
| Độ khớp `manifest.json` ↔ `menu.csv` | `0` sai lệch về `id`, `name`, `category_id`, `category`, `price`, `currency`, `image` (được kiểm tra tự động trong [photodata.test.ts](file:///Users/minhhuy/quanLyCofffee/apps/pos-desktop/src/data/menu/photodata.test.ts)) | Đạt |
| Trùng lặp ID / đường dẫn không an toàn | `0` trùng `id`, `0` đường dẫn chứa `..`, URL ngoài hoặc ký tự backslash | Đạt |
| Giá trị tiền tệ | `100%` `VND` dạng số nguyên dương (`7.000 ₫` đến `120.000 ₫`), không sửa đổi giá | Đạt |

---

## 2. Phân bổ 10 danh mục thực đơn

| STT | `category_id` | Tên hiển thị tiếng Việt | Số món |
| --- | --- | --- | ---: |
| 1 | `coffee` | Cà phê | 4 |
| 2 | `matcha` | Matcha | 5 |
| 3 | `fruit_tea` | Trà hoa quả | 6 |
| 4 | `yogurt` | Sữa chua mix vị | 5 |
| 5 | `milk_tea` | Trà sữa | 4 |
| 6 | `juice` | Nước ép | 4 |
| 7 | `smoothie` | Sinh tố | 4 |
| 8 | `ice_cream` | Kem mix vị | 7 |
| 9 | `topping` | Topping trà sữa | 5 |
| 10 | `snack` | Đồ ăn vặt | 11 |
| **Tổng** | **10 nhóm** | **Toàn bộ thực đơn** | **55** |

---

## 3. Minh bạch nguồn ảnh & Cơ chế bảo vệ đường dẫn

- **Ghi nhận trung thực nguồn ảnh:** Tất cả 55 món trong `photodata/manifest.json` có thuộc tính `"ai_generated": true`. Đây là ảnh sản phẩm minh họa do AI tạo phục vụ bản dựng demo POS và được ghi chú rõ tại chân thanh bên trái và chân khu vực lưới món, không tự nhận là ảnh chụp thật tại quán.
- **Tách biệt dữ liệu khỏi UI & chuẩn hóa đường dẫn:** [imageResolver.ts](file:///Users/minhhuy/quanLyCofffee/apps/pos-desktop/src/data/menu/imageResolver.ts) chỉ cho phép đường dẫn tương đối khớp mẫu `^images/[a-z0-9_]+/[a-z0-9_]+\.jpg$` và ánh xạ sang `/photodata/...`, tuyệt đối không hardcode đường dẫn máy Mac cá nhân hay URL bên ngoài.
- **Fixture đơn hàng mẫu (`DEMO`):** [demoOrderFixture.ts](file:///Users/minhhuy/quanLyCofffee/apps/pos-desktop/src/data/menu/demoOrderFixture.ts) tạo đơn mẫu tĩnh hoàn toàn từ ID và giá thật trong `photodataMenu` (`default` 6 dòng / 7 món / `235.000 ₫`, và `many` 10 dòng / 12 món / `540.000 ₫`), không thêm thuế hoặc giảm giá tự nghĩ ra.
