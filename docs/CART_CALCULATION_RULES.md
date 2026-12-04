# Quy tắc Tính toán Tiền VND & Validation Biên (`BP-06`)

- **Module nguồn:** [moneyMath.ts](file:///Users/minhhuy/quanLyCofffee/apps/pos-desktop/src/domain/cart/moneyMath.ts)
- **Nguyên tắc cốt lõi:** `100%` `INTEGER VND`, tất định (deterministic), bất biến (pure functions), không dùng số thực dấu phẩy động (`float`), không đọc lại chuỗi đã format bằng `Intl.NumberFormat('vi-VN')` để tính toán.

---

## 1. Công thức chuẩn

$$\text{Unit Price} = \text{Base Price} + \text{Size Adjustment} + \sum (\text{Modifier Price} \times \text{Modifier Quantity})$$

$$\text{Line Total} = \text{Unit Price} \times \text{Quantity}$$

$$\text{Cart Subtotal} = \sum \text{Line Total}$$

$$\text{Cart Total} = \text{Cart Subtotal} - \text{Validated Discount}$$

- UI không bao giờ tự giữ `total` tĩnh: `OrderSummary` luôn gọi trực tiếp `calculateCartTotal(cart.lines, cart.discount)` mỗi khi render.
- Khi tăng/giảm số lượng, chỉnh modifier hoặc xóa món, toàn bộ `subtotalVnd` và `totalVnd` được tính lại từ gốc.

---

## 2. Bảo vệ chống lỗi số học & dữ liệu biên (`TC-BP06-03`)

- **Kiểm tra số nguyên an toàn:** mọi đầu vào tiền phải thỏa `Number.isSafeInteger` (từ chối `NaN`, `Infinity`, `-Infinity`, số thập phân như `30000.5`, hoặc vượt `Number.MAX_SAFE_INTEGER`).
- **Kiểm tra giới hạn âm:** `basePriceVnd > 0`, `size.adjustmentVnd >= 0`, `modifier.priceVnd >= 0`, `discount.amountVnd >= 0`, `quantity` thuộc `1..999` (hoặc `0` khi cập nhật xóa dòng trong `updateCartItemQuantity`).
- **Chống tràn số nguyên (Overflow Guard):** phép cộng (`safeAddVnd`) và phép nhân (`safeMultiplyVnd`) thực hiện bằng `BigInt` nội bộ rồi đối chiếu với `BigInt(Number.MAX_SAFE_INTEGER)`, ném `CartDomainError('INTEGER_OVERFLOW', ...)` thay vì âm thầm sai số.
- **Giảm giá (`validateDiscount`):** từ chối giảm giá âm hoặc lớn hơn `subtotalVnd` (`DISCOUNT_EXCEEDS_SUBTOTAL`), bảo đảm `totalVnd >= 0`. Chính sách giảm giá thực tế cho nhân viên (`STAFF`) vẫn giữ `PENDING_OWNER_DECISION`.
- **Ghi chú món:** độ dài tối đa `120` ký tự sau `trim()`, không tự thay đổi đơn giá, không render HTML thô.
