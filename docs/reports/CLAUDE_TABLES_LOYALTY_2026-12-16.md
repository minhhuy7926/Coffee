# Mở bàn tại quán và tích điểm: vì sao chưa dùng được (Claude, 16/12/2026)

Chủ quán báo: phần mở bàn tại quán và phần tích điểm trên POS chưa dùng được.

Cách kiểm tra:
- Đọc **bản sao** cơ sở dữ liệu của POS đang cài, chỉ đếm số dòng, không in dữ liệu khách.
- Xem màn hình POS. Chỉ bấm "Tại quán" rồi trả lại "Mang đi" trên đơn nháp trống, không tạo đơn.
- Đọc mã nguồn.
- Chạy kiểm chứng cục bộ bằng dữ liệu thử.

**Không deploy, không push, không ghi gì vào Cloud production.** Việc đọc D1 production đã bị chặn và mình không thử cách khác.

## Kết luận

| Phần | Nguyên nhân | Mã POS | Cần làm |
|---|---|---|---|
| Mở bàn tại quán | Lúc 17:54, POS kéo danh sách bàn từ Cloud **thành công** nhưng Cloud trả về **0 bàn**. Chọn "Tại quán" chỉ thấy "Chưa có bàn nào đang bật từ Admin Web". | Đã đủ, kiểm chứng **15/15 PASS** (bảng A) | Chủ quán tạo bàn trong Admin Web → **Quản lý bàn** → **Thêm bàn**. POS tự nhận trong vài giây hoặc ở lần mở lại. |
| Tích điểm | POS gọi `/api/v1/devices/self/loyalty/rules`, nhưng Worker production **chưa có đường này**. Migration 0017/0018 và Worker mới chưa được deploy (cổng `DUYET BP-17`). POS không có quy tắc nào (`loyalty_rule_cache` trống) nên ẩn phần tích điểm. | Đã đủ, kiểm chứng **36/36 PASS** ở báo cáo đơn 0 ₫ | (1) Chủ quán duyệt `DUYET BP-17`. (2) Deploy theo thứ tự: xuất D1 → migration 0017, 0018 → Worker → Admin Web. (3) Admin Web → **Khách hàng** → **Quy tắc tích điểm**, lưu quy tắc B. POS nhận quy tắc ở lần mở màn thanh toán kế tiếp. |

**Một lỗi hiển thị (đã giao Codex):** khi Cloud chưa có tính năng tích điểm, POS báo "Chưa cấu hình quy tắc tích điểm". Câu này sai nguyên nhân, vì `refresh_rules_with_client` bỏ qua mọi lỗi (404, mất mạng). Codex sẽ tách ba trường hợp: Cloud chưa cập nhật, chủ quán chưa đặt quy tắc, mất mạng. Codex cũng sửa câu hướng dẫn khi chưa có bàn. Claude không sửa `apps/pos-desktop/src` vì Codex đang làm lại giao diện ở đó.

## A. Kiểm chứng mở bàn: POS → Worker → D1 (cục bộ)

- **Lệnh** (trong `apps/cloud-api`):

  ```powershell
  $env:CARGO_TARGET_DIR = "<thư mục build riêng>"; node test/e2e/posDineIn.e2e.mjs <file-kết-quả.json>
  ```

- **File mới:**
  - `apps/pos-desktop/src-tauri/tests/dine_in_worker_e2e.rs`: `#[ignore]`, chỉ gọi hàm Rust thật, mỗi pha là một tiến trình POS riêng.
  - `apps/cloud-api/test/e2e/posDineIn.e2e.mjs`: D1 tạm, `wrangler dev --local`, khóa sinh ngẫu nhiên.

| # | Kiểm tra | Kết quả |
|---|---|---|
| 1 | Cloud chưa có bàn: POS kéo về 0 bàn, không lỗi (đúng như máy đang cài) | PASS |
| 2 | Tại quán mà không chọn bàn bị từ chối: "Vui lòng chọn một bàn đang bật cho đơn Tại quán." | PASS |
| 3 | API Admin (cùng API trang Quản lý bàn gọi) tạo B01, B02, B03, rồi tắt B03 | PASS |
| 4 | POS kéo về B01, B02 đang bật và B03 đã tắt | PASS |
| 5 | POS mở và giữ đơn Tại quán trên Bàn 01 | PASS |
| 6 | Chọn bàn đã tắt bị từ chối: "Bàn 'Bàn sân thượng' đã bị tắt bởi Admin…" | PASS |
| 7 | Chọn bàn không có trong danh sách Cloud bị từ chối | PASS |
| 8 | Đơn Mang đi gắn bàn bị từ chối | PASS |
| 9 | Khởi động lại POS: đơn giữ vẫn OPEN trên Bàn 01 | PASS |
| 10 | Thanh toán 30.000 ₫, khách đưa 50.000 ₫, thối 20.000 ₫ | PASS |
| 11 | Đồng bộ: HTTP 200, ACK; lần đồng bộ thứ hai không gửi lại gì | PASS |
| 12 | POS: đơn PAID, vẫn Tại quán, Bàn 01 | PASS |
| 13 | D1: đúng một đơn PAID, tiền mặt 30.000 ₫, `DINE_IN`, đúng mã bàn B01, tên "Bàn 01" | PASS |
| 14 | Báo cáo doanh thu Admin: +30.000 ₫, +1 đơn có thu tiền | PASS |
| 15 | Danh sách đơn Admin hiện đơn kèm "Bàn 01" | PASS |

**Tổng: 15 PASS / 0 FAIL.**

## Trạng thái

| Hạng mục | Trạng thái |
|---|---|
| Mở bàn, lớp Rust POS + Worker + D1 (cục bộ) | **PASS** |
| Mở bàn trên POS đang cài, sau khi chủ quán tạo bàn | **UNVERIFIED**: chờ chủ quán tạo bàn trong Admin Web. Claude không tạo vì cần đăng nhập Admin, mà mật khẩu là của chủ quán. |
| Tích điểm, lớp Rust POS + Worker + D1 (cục bộ) | **PASS** (36/36, `CLAUDE_E2E_ZERO_TOTAL_2026-12-16.md`) |
| Tích điểm trên production | **BLOCKED**: chờ `DUYET BP-17` rồi deploy |
| Báo đúng nguyên nhân khi chưa có tích điểm | **FAIL nhỏ**, đã giao Codex |
| Admin Web production đã có trang "Quản lý bàn" | **UNVERIFIED**: Claude không xem được bản đang chạy. Nếu thiếu, trang này đi cùng lần deploy Admin Web. |

Các BP rủi ro cao vẫn ở `AWAITING_OWNER_ACCEPTANCE`. Không bước nào được tự chuyển sang PASS trên production.
