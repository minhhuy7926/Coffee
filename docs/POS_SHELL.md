# BrewPOS Three-Column POS Shell (`BP-04`)

- **Bước lộ trình:** `BP-04` — Three-Column POS Shell & Photodata Menu Integration (Phase 1 — Demo Only)
- **Trạng thái hoàn thành kỹ thuật:** Hoàn thành phần giao diện demo tĩnh, sẵn sàng nghiệm thu bước `BP-04`
- **Target sản phẩm chính thức:** Windows 10/11 x64 (`BrewPOS Terminal`, ưu tiên tối ưu `1366×768`)

---

## 1. Kiến trúc tổng thể & Ngôn ngữ thiết kế

Giao diện POS Terminal lấy cảm hứng bố cục 3 cột rõ ràng (cột danh mục tối màu bên trái, lưới sản phẩm sáng ở giữa, bảng đơn hàng bên phải) và chuẩn hóa hoàn toàn theo hệ thống thiết kế BrewPOS (`Square POS × Linear × Stripe Dashboard`):

- **Màu sắc & Token (`design-system/tokens.css`):**
  - Toàn bộ CSS tại [pos.css](file:///Users/minhhuy/quanLyCofffee/apps/pos-desktop/src/components/pos/pos.css) sử dụng 100% CSS custom properties từ `tokens.css` (`HEX_HARDCODE_COUNT = 0`, `TRANSITION_ALL_COUNT = 0`).
  - Nền canvas `#F6F7F9` (`--color-bg-canvas`), bề mặt thẻ/bảng `#FFFFFF` (`--color-bg-surface`), thanh danh mục trung tính tối `#111827` (`--primitive-slate-900`), trạng thái chọn & giá nhấn `#1D4ED8` (`--color-primary`).
  - Không dùng màu cam trang trí, không gradient, không glassmorphism, không dùng emoji thay icon chức năng (chỉ dùng SVG Lucide `strokeWidth={1.75}`).
- **Typography & Tiền tệ:**
  - `Be Vietnam Pro` cho toàn bộ nhãn tiếng Việt (`line-height >= 1.4` ở tiêu đề, nút, tên món).
  - `JetBrains Mono` cho mã đơn mẫu (`DEMO-2408`) và nhãn phạm vi `BP-05`.
  - Toàn bộ giá tiền và số lượng dùng `tabular-nums` và hàm [formatMoney.ts](file:///Users/minhhuy/quanLyCofffee/apps/pos-desktop/src/utils/formatMoney.ts) (`vi-VN` / VND không thập phân).

---

## 2. Cấu trúc Component

| Component / File | Vai trò | File nguồn |
| --- | --- | --- |
| `POSShellPage` | Điều phối trạng thái chọn danh mục (`activeCategoryId`) và xem trước món (`selectedItem`) không làm thay đổi đơn hàng | [POSShellPage.tsx](file:///Users/minhhuy/quanLyCofffee/apps/pos-desktop/src/pages/POSShellPage.tsx) |
| `POSLayout` | Khung 3 cột cố định header/rail, cuộn độc lập vùng giữa và vùng danh sách đơn | [POSLayout.tsx](file:///Users/minhhuy/quanLyCofffee/apps/pos-desktop/src/components/pos/POSLayout.tsx) |
| `POSHeader` & `SystemStatus` | Logo BrewPOS, ô tìm kiếm `BP-05` (disabled rõ ràng), badge `DEMO · BP-04`, trạng thái offline-first và thu ngân mẫu | [POSHeader.tsx](file:///Users/minhhuy/quanLyCofffee/apps/pos-desktop/src/components/pos/POSHeader.tsx), [SystemStatus.tsx](file:///Users/minhhuy/quanLyCofffee/apps/pos-desktop/src/components/pos/SystemStatus.tsx) |
| `CategorySidebar` | Thanh trái hiển thị `Tất cả món (55)` + 10 nhóm từ `photodata`, nhãn nằm ngang dễ đọc, hỗ trợ `ArrowUp/ArrowDown/Home/End` | [CategorySidebar.tsx](file:///Users/minhhuy/quanLyCofffee/apps/pos-desktop/src/components/pos/CategorySidebar.tsx) |
| `ProductCatalog` & `ProductCard` | Lưới 3–5 cột tự thích ứng, thẻ tối giản ảnh `1:1` + tên tiếng Việt + giá VND, có đủ trạng thái loading/empty/error/disabled/selected | [ProductCatalog.tsx](file:///Users/minhhuy/quanLyCofffee/apps/pos-desktop/src/components/pos/ProductCatalog.tsx), [ProductCard.tsx](file:///Users/minhhuy/quanLyCofffee/apps/pos-desktop/src/components/pos/ProductCard.tsx) |
| `OrderPanel`, `OrderItem`, `OrderSummary` | Rail phải cố định header + summary + CTA, danh sách cuộn ở giữa hiển thị fixture tĩnh từ `photodata` | [OrderPanel.tsx](file:///Users/minhhuy/quanLyCofffee/apps/pos-desktop/src/components/pos/OrderPanel.tsx), [OrderItem.tsx](file:///Users/minhhuy/quanLyCofffee/apps/pos-desktop/src/components/pos/OrderItem.tsx), [OrderSummary.tsx](file:///Users/minhhuy/quanLyCofffee/apps/pos-desktop/src/components/pos/OrderSummary.tsx) |

---

## 3. Breakpoints & Khả năng sử dụng (Mouse / Keyboard / Touch)

- **`>= 1024px` (Desktop / Máy POS quầy):**
  - Sidebar trái: `clamp(208px, 16vw, 232px)` — đảm bảo đủ bề rộng hiển thị trọn vẹn tên nhóm dài như `"Sữa chua mix vị"` và `"Topping trà sữa"` mà không cắt dấu `...` trên `1280×720` và `1366×768`.
  - Lưới sản phẩm giữa: 3 cột tại `1280×720` và `1366×768`, tự mở rộng 4 cột từ `>= 1520px` (`1920×1080`) và 5 cột từ `>= 2100px` (`2560×1440`). Ảnh món giữ tỷ lệ `1:1` (`max-width: 196px`) giúp hiển thị trọn vẹn **2 hàng đầy đủ** trên màn hình `1366×768` và mức phóng `125%`.
  - Rail đơn hàng phải: `clamp(316px, 24.5vw, 360px)`.
- **`< 1024px` (Cửa sổ thu gọn `900×720` / Responsive hẹp):**
  - Thanh danh mục chuyển thành dải cuộn ngang ở phía trên, lưới sản phẩm giảm xuống 2 cột (1 cột dưới `440px`), không gây tràn ngang (`horizontal overflow`).
- **Tương tác & An toàn:**
  - Mọi nút danh mục và thẻ sản phẩm có chiều cao tối thiểu `>= 44px` (`touch-action: manipulation`, `:focus-visible`).
  - Hỗ trợ điều hướng danh mục bằng bàn phím (`ArrowUp`, `ArrowDown`, `ArrowLeft`, `ArrowRight`, `Home`, `End`).

---

## 4. Ranh giới DEMO nghiêm ngặt (`BP-04`)

- **Tìm kiếm (`POSHeader`):** ô nhập hiển thị đúng vị trí thiết kế nhưng ở trạng thái `disabled` + `readOnly`, gắn nhãn `BP-05`.
- **Thao tác đơn hàng (`OrderPanel`):** chỉ hiển thị dữ liệu mẫu tĩnh (`DEMO-2408` hoặc `?demoOrder=many` -> `DEMO-2409`); nút `Xóa đơn` bị vô hiệu hóa; chạm thẻ sản phẩm chỉ mở dải xem mẫu ở thanh công cụ lưới món chứ không thêm/sửa số lượng trong đơn (`BP-06`).
- **Thanh toán (`OrderPanel`):** nút chính hiển thị **`Thanh toán — Chưa khả dụng`** và luôn `disabled` (`BP-07`). Chưa kết nối SQLite, Cloudflare, ngân hàng hoặc máy in nhiệt.
