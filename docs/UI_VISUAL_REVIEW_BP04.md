# Đánh giá Trực quan & Rà soát 4 Skills Giao diện — `BP-04`

- **Đối tượng rà soát:** Three-Column POS Shell (`POSHeader`, `CategorySidebar`, `ProductCatalog`, `ProductCard`, `OrderPanel`) trên dữ liệu thật `55 món / 10 danh mục` từ `photodata`.
- **Phạm vi kiểm tra thực tế:** `BROWSER` (Chrome Headless trên macOS) và `MACOS_TAURI` (`target/debug/brewpos-terminal`). Môi trường `WINDOWS_CI` và `WINDOWS_REAL` vẫn ở trạng thái `UNVERIFIED`.

---

## 1. Rà soát theo 4 Skills bắt buộc

1. **UI/UX Pro Max & DESIGN_SYSTEM (`Light Operate`):**
   - Áp dụng đúng bảng màu từ `design-system/tokens.css`: nền `#F6F7F9`, bề mặt thẻ `#FFFFFF`, sidebar tối trung tính `#111827`, màu nhấn `#1D4ED8`, giữ độ tương phản cao cho cả sidebar tối và nội dung chính sáng.
   - Đã loại bỏ các yếu tố không phù hợp từ ảnh tham chiếu: bỏ sắc cam, bỏ nhãn chữ xoay dọc 90° trên thanh trái (thay bằng nhãn tiếng Việt nằm ngang đầy đủ kèm icon Lucide + số lượng món), bỏ tiền tệ USD và chi tiết phụ giả lập (size cốc / topping tự nghĩ ra trên card).
2. **Frontend Design (Tiết chế & Chuyên nghiệp cho quầy):**
   - Thẻ sản phẩm giữ đúng 3 thành phần thiết yếu: ảnh `1:1`, tên món tiếng Việt rõ dấu, giá `vi-VN` (`tabular-nums`).
   - Đầy đủ tín hiệu trung thực: badge `DEMO · BP-04`, ô tìm kiếm `BP-05` vô hiệu hóa rõ ràng, nút chính `Thanh toán — Chưa khả dụng` vô hiệu hóa.
3. **Impeccable (`Operate` & `Craft Floor`):**
   - Bổ sung đủ trạng thái: `hover`, `focus-visible`, `active`, `selected`, `disabled`, `loading` (`Skeleton`), `empty` (`EmptyState`), `error` (`Alert`, fallback ảnh khi lỗi tải).
   - Loại bỏ toàn bộ màu hex viết tay trong mã nguồn (`HEX_HARDCODE_COUNT = 0`) và không dùng `transition: all` (`TRANSITION_ALL_COUNT = 0`).
4. **Web Design Guidelines (Tĩnh & Khả năng truy cập):**
   - Toàn bộ danh mục dùng `<button>` thực với `aria-pressed`, điều hướng bàn phím mũi tên / `Home` / `End`, vùng chạm `>= 44px`, `touch-action: manipulation`, vùng cuộn có `tabIndex={0}` và nhãn ngữ nghĩa tiếng Việt.

---

## 2. Nhật ký tinh chỉnh sau vòng chụp ảnh lần 1

Sau khi kiểm tra bộ ảnh chụp lần 1 ở `1366×768`, `1280×720` và mức phóng `125%` (`1093×614`), đã phát hiện 4 điểm cần tối ưu và chỉnh sửa ngay trước khi chụp lại bộ ảnh nghiệm thu cuối:

1. **Cắt chữ ở sidebar hẹp:** Nhãn `"Sữa chua mix vị"` và `"Topping trà sữa"` bị rút gọn `...` ở `1280×720` và `1366×768` -> Đã mở rộng bề rộng sidebar lên `clamp(208px, 16vw, 232px)`, hiển thị nguyên vẹn cả 10 tên nhóm tiếng Việt không còn dấu `...`.
2. **Tiêu đề OrderPanel bị xuống dòng nút `Xóa đơn`:** Badge `DEMO` và nút `Xóa đơn` cạnh nhau làm chữ `"Xóa đơn"` xuống 2 dòng -> Đã tách bố cục gọn thành hàng tiêu đề (`Đơn hàng mẫu` + `DEMO-2408` + badge `DEMO`) và hàng phụ (`Tại quầy · Bàn 04` + nút `Xóa đơn` `white-space: nowrap`).
3. **Giá hàng sản phẩm thứ 2 sát mép dưới tại `1366×768`:** Ở vòng 1, hàng 2 bị chạm mép dưới viewport -> Đã thu gọn header (`50px`), toolbar và giới hạn `max-width: 196px` cho khung ảnh `1:1` bên trong card, giúp **trọn vẹn 2 hàng (6 sản phẩm)** hiển thị hoàn chỉnh kèm giá và icon trên màn hình `1366×768` và `125%` scaling.
4. **Placeholder tìm kiếm dài ở `125%`:** Rút gọn thành `"Tìm nhanh món theo tên… (BP-05)"` và cố định `white-space: nowrap` cho nút `Thanh toán — Chưa khả dụng`.

---

## 3. Danh mục ảnh bằng chứng (`docs/evidence/BP-04/`)

- `1366×768` (Baseline Windows POS): [browser_1366x768_all.png](file:///Users/minhhuy/quanLyCofffee/docs/evidence/BP-04/browser_1366x768_all.png)
- `1366×768` @ `125%` DPI scaling (`1093×614` CSS px): [browser_1366x768_scale125.png](file:///Users/minhhuy/quanLyCofffee/docs/evidence/BP-04/browser_1366x768_scale125.png)
- `1280×720`: [browser_1280x720_all.png](file:///Users/minhhuy/quanLyCofffee/docs/evidence/BP-04/browser_1280x720_all.png)
- `1920×1080`: [browser_1920x1080_all.png](file:///Users/minhhuy/quanLyCofffee/docs/evidence/BP-04/browser_1920x1080_all.png)
- `2560×1440`: [browser_2560x1440_all.png](file:///Users/minhhuy/quanLyCofffee/docs/evidence/BP-04/browser_2560x1440_all.png)
- Responsive thu gọn `900×720`: [browser_900x720_compact.png](file:///Users/minhhuy/quanLyCofffee/docs/evidence/BP-04/browser_900x720_compact.png)
- Theo danh mục (`coffee`, `matcha`, `fruit_tea`): [browser_1366x768_coffee.png](file:///Users/minhhuy/quanLyCofffee/docs/evidence/BP-04/browser_1366x768_coffee.png), [browser_1366x768_matcha.png](file:///Users/minhhuy/quanLyCofffee/docs/evidence/BP-04/browser_1366x768_matcha.png), [browser_1366x768_fruit_tea.png](file:///Users/minhhuy/quanLyCofffee/docs/evidence/BP-04/browser_1366x768_fruit_tea.png)
- Trạng thái đơn nhiều món + nhóm `Đồ ăn vặt` (11 món): [browser_1366x768_snack_many.png](file:///Users/minhhuy/quanLyCofffee/docs/evidence/BP-04/browser_1366x768_snack_many.png)
