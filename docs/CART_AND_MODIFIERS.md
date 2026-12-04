# BrewPOS Interactive Cart & Modifiers Architecture (`BP-06`)

- **Bước lộ trình:** `BP-06` — Interactive Cart, Product Modifiers & Deterministic VND Calculations (Phase 1 — DEMO Only)
- **Phạm vi thực thi:** Giỏ hàng tương tác chạy trong bộ nhớ (in-memory), tùy chỉnh số lượng/topping DEMO/ghi chú và phép tính `INTEGER VND` thuần hàm tách biệt khỏi React UI.

---

## 1. Cấu trúc dữ liệu giỏ hàng ([types.ts](file:///Users/minhhuy/quanLyCofffee/apps/pos-desktop/src/domain/cart/types.ts))

- `CartState`: `{ orderCode, nextLineSeq, isDemo: true, lines, discount }` — mặc định khởi tạo rỗng (`createEmptyCart('DEMO-CART')`), không tự nạp đơn mẫu tĩnh sau khi xóa, không lưu SQLite hoặc Cloudflare.
- `CartLine`: mỗi dòng mang:
  - `lineId` ổn định dạng `${orderCode}-L${nextLineSeq}` (không dùng chỉ số mảng, không dùng `Date.now()` hoặc `Math.random()`).
  - `productId`, `productName` snapshot, `basePriceVnd` snapshot (`INTEGER VND`), `imageSrc`.
  - `quantity` (`1..999`), `size` (`SizeOption | null`), `modifiers` (`ModifierOption[]`), `note` (`0..120` ký tự).
  - `configurationKey`: khóa cấu hình chuẩn hóa gồm `productId + size + modifiers sắp xếp theo ID + note`, giúp tự động gộp dòng khi trùng cấu hình và **tách dòng riêng** khi khác size, topping hoặc ghi chú.

---

## 2. Nghiệp vụ thao tác giỏ hàng ([cartOperations.ts](file:///Users/minhhuy/quanLyCofffee/apps/pos-desktop/src/domain/cart/cartOperations.ts))

| Hàm / Thao tác | Hành vi chính xác |
| --- | --- |
| `addCartItem(cart, input)` | Từ chối `soldOutDemo`, kiểm tra `basePriceVnd` / `quantity` / `modifiers` / `note`; gộp nếu trùng `configurationKey`, tạo dòng mới nếu khác tùy chọn/ghi chú. |
| `updateCartItemQuantity(cart, lineId, qty)` | Chấp nhận `0..999`; giảm từ `1` về `0` tự động gọi `removeCartItem` để xóa gọn không để item mồ côi; từ chối số âm, thập phân, `NaN`, `Infinity`, hoặc vượt `999`. |
| `removeCartItem(cart, lineId)` | Xóa đúng `lineId`, trả mảng bất biến mới. |
| `clearCart(cart)` | Đặt `lines = []`, `discount = null`. Trên UI bắt buộc đi qua Dialog xác nhận trước khi gọi. |
| `updateCartItemModifiers` / `updateCartItemNote` | Cập nhật tùy chọn/ghi chú và tính lại `configurationKey` an toàn mà không ghi đè dữ liệu nguồn. |

---

## 3. UI Components (`apps/pos-desktop/src/components/pos/`)

- **[ProductCard.tsx](file:///Users/minhhuy/quanLyCofffee/apps/pos-desktop/src/components/pos/ProductCard.tsx):** Bọc trong `<article>` (không lồng `<button>` trong `<button>`). Nút chính thêm nhanh 1 món bằng 1 chạm; nút phụ `Tùy chỉnh` mở Dialog cấu hình; món hết hàng DEMO vô hiệu hóa cả hai nút và hiển thị huy hiệu **`Hết hàng (demo)`**.
- **[ProductCustomizeDialog.tsx](file:///Users/minhhuy/quanLyCofffee/apps/pos-desktop/src/components/pos/ProductCustomizeDialog.tsx):** Tái sử dụng `Dialog` + `Input` + `Alert` từ `BP-03` (focus trap, Escape, trả focus, hỗ trợ IME Telex/VNI tối đa `120` ký tự). Hiển thị giá đơn vị và tổng tiền dự kiến tức thì.
- **[OrderPanel.tsx](file:///Users/minhhuy/quanLyCofffee/apps/pos-desktop/src/components/pos/OrderPanel.tsx), [OrderItem.tsx](file:///Users/minhhuy/quanLyCofffee/apps/pos-desktop/src/components/pos/OrderItem.tsx), [OrderSummary.tsx](file:///Users/minhhuy/quanLyCofffee/apps/pos-desktop/src/components/pos/OrderSummary.tsx):** Header cố định, danh sách món cuộn độc lập với cụm `- / +` tách xa nút `Sửa` và `Xóa`, footer cố định hiển thị `Tổng cộng (DEMO)`, nút `Thanh toán — Chưa khả dụng` luôn disabled, và nhãn **`DEVELOPMENT / DEMO — Không có giao dịch thật`**.
- **QA Query Parameters (chỉ dùng cho kiểm thử hiển thị):** `?demoCart=single`, `?demoCart=many`, `?demoDialog=customize`, `?demoDialog=clear` (mặc định mở ứng dụng luôn là giỏ hàng rỗng `0 ₫`).
