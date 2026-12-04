# BrewPOS Cash Checkout Presentation (`BP-07 — DEMO Only`)

- **Bước lộ trình:** `BP-07` — Cash Checkout UI, Tender/Change Calculation & Safe DEMO Payment States (Phase 1 — DEMO Only)
- **Nguyên tắc an toàn cứng:** Chỉ mô phỏng giao diện kiểm tra thanh toán trong bộ nhớ; **không** ghi Payment, Financial Ledger, Sync Outbox, PrintJob, Receipt, hay gọi API ngân hàng / Cloudflare.

---

## 1. Luồng thao tác tại quầy (`BP-07`)

1. Giỏ rỗng (`0 ₫`): nút chính ở `OrderPanel` hiển thị `Thanh toán · DEMO` ở trạng thái `disabled`.
2. Giỏ có món hợp lệ (`totals.totalVnd > 0`): nút chính hiển thị **`Thanh toán · DEMO (XX.XXX ₫)`**; bấm mở [CheckoutDialog.tsx](file:///Users/minhhuy/quanLyCofffee/apps/pos-desktop/src/components/pos/CheckoutDialog.tsx).
3. Trong `CheckoutDialog`:
   - **Header & Tóm tắt đơn:** tiêu đề `"Thanh toán"`, badge `DEMO · BP-07`, mã đơn `DEMO-CART`, số món và **`Tổng cần thu`** (`formatVnd(totals.totalVnd)`, `tabular-nums`).
   - **Phương thức thanh toán:** `Tiền mặt (DEMO)` đang chọn; `Chuyển khoản QR` hiển thị rõ **`Chưa khả dụng`** và `disabled` (chưa tạo QR hay thông tin ngân hàng thật).
   - **Ô nhập `Tiền khách đưa (VND)`:** hỗ trợ `inputMode="numeric"`, dán (paste) tự do, giữ nguyên chuỗi gõ, kèm 4 gợi ý mệnh giá phù hợp (`Vừa đủ`, `100.000 ₫`, `200.000 ₫`, `500.000 ₫`).
   - **Tiền thừa / Thiếu tiền:** hiển thị ngay `Tiền thừa` (xanh lá khi đủ/dư) hoặc `Khách đưa chưa đủ tiền · Thiếu XX.XXX ₫` (vàng cảnh báo khi thiếu).
   - **Kiểm tra mô phỏng (`Kiểm tra thanh toán · DEMO`):** chỉ kích hoạt khi hợp lệ; dùng `confirmLockRef` đồng bộ + khóa snapshot `totalVnd:tenderedVnd` để chống double-click hoặc nhấn Enter lặp. Sau khi kiểm tra chỉ hiện cảnh báo `DEMO` (**"Đã kiểm tra số tiền (DEMO)"** — *"Đây chỉ là mô phỏng. Đơn hàng chưa được thanh toán hoặc ghi nhận doanh thu."*), không xóa giỏ, không hiện phiếu "Đã thanh toán".

---

## 2. Hàm thuần tính tiền & kiểm tra đầu vào ([cashCheckout.ts](file:///Users/minhhuy/quanLyCofffee/apps/pos-desktop/src/domain/checkout/cashCheckout.ts))

| Hàm | Vai trò | Quy tắc chặt chẽ |
| --- | --- | --- |
| `parseCashTenderInput(raw)` | Phân tích chuỗi tiền khách đưa thành `INTEGER VND` | Cho phép chữ số nguyên (`100000`) hoặc nhóm nghìn dấu chấm kiểu Việt (`100.000`, `1.250.000`). Từ chối âm, thập phân (`10000.5`), `100,000`, `0.500`, ký hiệu khoa học (`1e5`), ký tự lạ và vượt `Number.MAX_SAFE_INTEGER`. Không làm tròn ngầm. |
| `calculateCashChange(total, tendered)` | Tính tiền thừa hoặc tiền thiếu | Tận dụng `assertPositiveSafeIntegerVnd` & `assertNonNegativeSafeIntegerVnd` từ `moneyMath.ts`. Không bao giờ trả tiền thừa âm. |
| `evaluateCashCheckout(total, raw)` | Tổng hợp 5 trạng thái (`invalid_cart` \| `empty` \| `invalid_input` \| `insufficient` \| `ready`) | Điều khiển duy nhất trạng thái UI và cờ `canConfirmDemo`. |
| `getQuickTenderSuggestions(total)` | Tạo nút mệnh giá gợi ý | Luôn có `"Vừa đủ"` bằng đúng `total` + tối đa 3 mệnh giá lớn hơn `total` từ `[50.000, 100.000, 200.000, 500.000]`. |

---

## 3. QA URL Parameters (chỉ phục vụ ảnh kiểm thử)

- `?demoCart=tc07`: nạp đúng `2 × Đen đá` (`60.000 ₫`) + `1 × Snack` (`10.000 ₫`) = `70.000 ₫` theo điều kiện `TC-BP07-01/02`.
- `?demoDialog=checkout&demoTender=...&demoConfirm=1`: mở sẵn `CheckoutDialog` để chụp kiểm tra ở các độ phân giải `1280×720`, `1366×768`, `1920×1080`, `2560×1440`.
