# Báo cáo Antigravity IDE — Giao diện POS Tích điểm & Hóa đơn 0 ₫ — 16/12/2026

- **Bên:** Antigravity
- **Phạm vi được giao:** `apps/pos-desktop/src/**` trên Windows (giao diện trắng–đen điểm đồng thau phương án B). Không sửa `src-tauri/**`, `apps/cloud-api/**`, `apps/admin-web/**`, `design-system/**`. Không deploy, không push Git, chỉ dùng dữ liệu giả để test và chụp ảnh.
- **Thư mục sao lưu bản gốc trước khi sửa:** `docs/reports/backups/antigravity-loyalty-2026-12-16/`

## File đã tạo và đã sửa

### File tạo mới trong `apps/pos-desktop/src/`
1. `apps/pos-desktop/src/data/loyalty/loyaltyService.ts` — Nối 7 lệnh Tauri thật (`loyalty_get_rules`, `loyalty_lookup_customer`, `loyalty_create_customer`, `loyalty_attach_customer`, `loyalty_set_redeem`, `loyalty_member_card`, `loyalty_sync_status`) kèm `sessionToken`, xử lý `StorageError`, kiểm tra định dạng số di động Việt Nam (`validateVietnamPhoneInput`), và `createDemoLoyaltyService` (chỉ dùng xem trước dữ liệu giả ngoài Tauri).
2. `apps/pos-desktop/src/data/loyalty/index.ts`
3. `apps/pos-desktop/src/components/pos/LoyaltyCustomerLookup.tsx` — Hộp hỏi *"Khách có muốn tích điểm không?"* (`Không, thanh toán luôn` / `Có, nhập số điện thoại`), tra cứu SQLite cục bộ, hiển thị số đã che + tên + số dư để xác nhận *"Đúng khách · Tiếp tục"*, tạo hồ sơ mới (tên không bắt buộc), mô tả trung thực phạm vi tra cứu cục bộ.
4. `apps/pos-desktop/src/components/pos/LoyaltyRedeemControl.tsx` — Hiển thị khách đã gắn, điểm hiện có, nhập điểm muốn đổi và hiển thị dòng giảm giá từ backend `loyalty_set_redeem` (không tự tính lại công thức ở frontend).
5. `apps/pos-desktop/src/components/pos/MemberCardDialog.tsx` — Thẻ thành viên tối theo `--color-rail-*`, hiện tên, số đã che, điểm hiện có và tối đa 20 giao dịch điểm gần nhất từ `loyalty_member_card`.
6. `apps/pos-desktop/src/components/pos/OrderReceiptPreview.tsx` — Bản xem trước hóa đơn hiển thị rõ `Tạm tính`, `Đổi điểm (N điểm) −M ₫`, `Khách trả 0 ₫`, trạng thái `Đã chốt`, badge tách biệt `Chờ đồng bộ lên Cloud` (`PENDING_SYNC`), và trạng thái in trung thực (`Chưa tạo lệnh in (print_job)` cho đơn 0 ₫; chỉ hiện `Đã in` khi `printStatus === 'PRINTED'`).
7. `apps/pos-desktop/src/components/pos/loyaltyCheckout.test.tsx` — Bộ test Vitest cho toàn bộ luồng tích điểm, đơn 0 ₫ và lịch sử hóa đơn.

### File đã sửa trong `apps/pos-desktop/src/` (đều đã sao lưu ở `docs/reports/backups/antigravity-loyalty-2026-12-16/`)
- `apps/pos-desktop/src/data/orders/orderService.ts`
- `apps/pos-desktop/src/components/pos/OrderSummary.tsx`
- `apps/pos-desktop/src/components/pos/OrderPanel.tsx`
- `apps/pos-desktop/src/components/pos/CheckoutDialog.tsx`
- `apps/pos-desktop/src/components/pos/SalesHistoryDialog.tsx`
- `apps/pos-desktop/src/components/pos/SystemStatus.tsx`
- `apps/pos-desktop/src/components/pos/POSHeader.tsx`
- `apps/pos-desktop/src/components/pos/index.ts`
- `apps/pos-desktop/src/components/pos/pos.css`
- `apps/pos-desktop/src/components/pos/posOrderCoffee.css`
- `apps/pos-desktop/src/pages/POSShellPage.tsx`

## Lệnh test + kết quả thật (chạy sau lần sửa cuối tại `apps/pos-desktop`)

| Lệnh | Kết quả |
|---|---|
| `npx.cmd tsc --noEmit` | **PASS** (exit 0) |
| `npx.cmd vitest run` | **PASS** → **24 passed / 24 test files, 90 passed / 90 tests** (gồm 9 test mới trong `src/components/pos/loyaltyCheckout.test.tsx` phủ: 7 lệnh Tauri IPC, khách từ chối, số điện thoại sai, chưa bật quy tắc, hết/thiếu điểm, đơn 0 ₫ + chặn bấm đôi + retry giữ nguyên `idempotency_key` + `PENDING_SYNC`, đơn còn tiền giữ nguyên luồng tiền mặt/SePay QR, mất mạng/chờ đồng bộ + Thẻ thành viên + IME/Esc, mở lại hóa đơn lịch sử + báo thiếu trường điểm lịch sử) |
| `npx.cmd vite build` | **PASS** (exit 0, bundle hoàn tất) |
| Kiểm tra CSS token (`Select-String` tìm hex cứng `#...` hoặc `transition: all` trong `apps/pos-desktop/src/**/*.css`) | **PASS** (0 vi phạm) |

## Ảnh chụp kiểm tra (dữ liệu giả)

Thư mục: `docs/evidence/loyalty-pos-ui-2026-12-16/` (chụp bằng Microsoft Edge headless ở 4 độ phân giải):
- `1280x720-loyalty-prompt.png` — Hộp hỏi *"Khách có muốn tích điểm không?"* trên Order Rail tối (`1280×720`)
- `1280x720-loyalty-lookup.png` — Nhập SĐT tra cứu SQLite cục bộ (`1280×720`)
- `1366x768-loyalty-zero-checkout.png` — Nhánh chốt đơn `0 ₫`: nút **Chốt đơn 0 ₫ (trả bằng điểm)**, ẩn ô tiền khách đưa & QR (`1366×768`)
- `1366x768-loyalty-offline-rail.png` — Order Rail tối `#111111`, nút đồng thau `#C9A46A`, khách gắn `09•• ••• 123`, trạng thái chờ đồng bộ (`1366×768`)
- `1366x768-loyalty-no-rules.png` — Chưa có quy tắc tích điểm, vẫn thanh toán tiền mặt/QR thông thường (`1366×768`)
- `1920x1080-loyalty-receipt.png` — Hóa đơn mẫu `0 ₫` sau khi chốt: `Tạm tính 30.000 ₫`, `Đổi điểm (60 điểm) −30.000 ₫`, `Khách trả 0 ₫`, badge `Đã chốt`, `Chờ đồng bộ lên Cloud`, `Chưa tạo lệnh in (print_job)` (`1920×1080`)
- `2560x1440-loyalty-member-card.png` — Thẻ thành viên tối và lịch sử giao dịch điểm (`2560×1440`)

## Bảng PASS / UNVERIFIED / BLOCKED

| Hạng mục | Trạng thái | Căn cứ |
|---|---|---|
| Giao diện Order Rail tối phương án B + tokens (không hex cứng, không `transition: all`) | **PASS** | Đã sửa CSS theo `tokens.css`, kiểm tra `Select-String` và ảnh chụp 4 độ phân giải |
| Nối 7 lệnh Tauri tích điểm, kiểm tra SĐT, bàn phím + IME tiếng Việt, nút **Chốt đơn 0 ₫ (trả bằng điểm)**, chặn bấm đôi, retry cùng `idempotency_key` | **PASS (unit/component test với mock Tauri)** | `npx.cmd tsc --noEmit` (exit 0), `npx.cmd vitest run` (24/24 files, 90/90 tests) |
| Chạy thật trong desktop app Tauri kết nối SQLite + Windows Spooler + Worker Cloud | **UNVERIFIED** | Chưa khởi chạy native Tauri desktop binary (`tauri dev`/`cargo`) trong phạm vi chỉnh sửa frontend này |
| Giao dịch SePay tiền thật & in giấy bill đơn `0 ₫` | **BLOCKED** | Chờ giao dịch ngân hàng thật của chủ quán và phía Rust bổ sung `print_job` cho đơn `0 ₫` |

## Đề nghị gửi cho Claude (Cloud/Điều phối) và Codex (Rust/SQLite)

1. **Thiếu dữ liệu điểm lịch sử trong `OrderDetail` (`apps/pos-desktop/src-tauri/src/storage/orders.rs:142` & `:405`):**
   - Hiện `get_order_detail` chưa join bảng `order_loyalty` / `loyalty_customers`, nên khi mở lại một hóa đơn đã chốt từ `SalesHistoryDialog`, `OrderDetail` chỉ có `discount_vnd` mà thiếu `redeem_points`, `redeem_value_vnd`, `phone_masked`, `display_name`, `rule_version`.
   - Giao diện đã tuân thủ không tự suy số điểm từ bảng giá/quy tắc hiện tại và hiển thị cảnh báo thiếu trường lịch sử khi `order.loyalty` chưa có dữ liệu. Đề nghị Codex bổ sung trường `loyalty?: { customer_id, phone_masked, display_name, redeem_points, redeem_value_vnd, base_discount_vnd, rule_version, earned_points }` vào `OrderDetail` (và khôi phục `order_loyalty` cho cả đơn chờ mở lại).
2. **Nhánh đơn `0 ₫` chưa tạo `print_job` (`payments.rs:confirm_zero_total_loyalty_order` & `printing.rs:346,372`):**
   - Bảng `print_jobs` đang ràng buộc `payment_id` vào `confirmed_payments`, nên đơn `0 ₫` không tạo lệnh in và không xem/in lại được trong `PrintQueueDialog`. Ngoài ra `printing.rs:414` đang in nhãn chung `"Giảm giá"` thay vì `"Đổi điểm (N điểm) -M đ"` và `"Khách trả: 0 đ"`.
3. **Tra cứu khách từ Cloud (`loyalty.rs:276`):**
   - `loyalty_lookup_customer` hiện chỉ đọc bảng `loyalty_customers` trong SQLite cục bộ. Khách được tạo từ Admin Web hoặc thiết bị khác sẽ chưa thấy tại quầy khi tra cứu nếu chưa có đồng bộ chiều kéo hoặc tra cứu fallback qua `GET /api/v1/devices/self/loyalty/customers?phone=...`.
4. **Quy trình kiểm tra `order_loyalty` khi sửa giỏ (`orders.rs:1039`):**
   - Khi đơn đang gắn `redeem_points > 0` mà thu ngân chỉnh sửa món trên POS, frontend đã chủ động gọi `loyalty_set_redeem(order_id, 0)` trước khi gọi `save_draft_or_open_order` để không vướng lỗi validation `"Hãy bỏ điểm đã đổi trước khi sửa đơn hàng"`.
