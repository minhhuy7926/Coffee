# Kết nối R2 cho một quán

Trạng thái ngày 04/12/2026: R2 đã kích hoạt. Bucket riêng đã tạo với lớp Standard và Public Access tắt. Worker hiện có là `brewpos-api-free`, đang dùng D1 `brewpos-free` qua binding `BREWPOS_DB`. Worker đã có binding R2 `BREWPOS_BACKUPS` và bản triển khai mới hiển thị Ready; bucket còn rỗng. Kiểm tra D1 trực tiếp cho thấy chỉ có `d1_migrations`, chưa có bảng `cloud_backups`, nên migration 0015 chưa áp dụng. Chưa có bản sao lưu Cloud nào được chứng minh là khôi phục được.

## Cấu hình đã chuẩn bị

- Cấu hình riêng trên máy phát triển và trong dự án gốc trên D: `apps/cloud-api/wrangler.free.jsonc`, đã khai báo binding `BREWPOS_BACKUPS` và `BACKUP_RETENTION_DAYS=30`. Tệp này nằm trong `.gitignore`, không đưa lên GitHub.
- Mẫu công khai không chứa ID tài khoản nằm tại `apps/cloud-api/wrangler.production.example.jsonc`.
- POS mã hóa SQLite trước khi gửi; Worker chỉ nhận bản mã hóa và lưu trên R2. Mật khẩu khôi phục do chủ quán nhập khi mở POS, không lưu trong repo hoặc Cloudflare.

## Các migration chưa áp dụng

D1 hiện chỉ ghi nhận đến `0010_demo_sheet_and_shifts.sql`. Năm migration còn lại sẽ được áp dụng cùng nhau nếu dùng lệnh `wrangler d1 migrations apply`:

| Migration | Thay đổi |
| --- | --- |
| `0011_dining_tables.sql` | Tạo danh sách bàn, thêm 3 cột vào đơn đã đồng bộ |
| `0012_inventory_drafts.sql` | Tạo bảng nguyên liệu và công thức nháp |
| `0013_promotion_drafts.sql` | Tạo bảng ưu đãi nháp |
| `0014_payroll_drafts.sql` | Tạo bảng đơn giá lương nháp |
| `0015_r2_backups.sql` | Tạo bảng chỉ mục sao lưu R2 và 2 index |

Tất cả 15 migration áp dụng thành công trên SQLite thử trống; đây chưa thay thế kiểm thử migration trên bản sao D1 đang chạy. Không có lệnh xóa bảng trong năm migration này.

## Trước khi bật trên Worker đang chạy

1. Sao lưu D1 và xem danh sách migration đã áp dụng. Migration cần cho R2 là `apps/cloud-api/migrations/0015_r2_backups.sql`; hiện chưa áp dụng trên D1 đang chạy. Việc áp dụng cần nghiệm thu thay đổi dữ liệu production theo `AGENTS.md` và `docs/AUTO_ACCEPTANCE_POLICY.md`.
2. Rà soát thay đổi Worker từ bản đang chạy đến bản nguồn, chạy test tích hợp D1/Worker trên môi trường có quyền Wrangler đầy đủ.
3. Binding bucket `BREWPOS_BACKUPS` đã được gắn. Khi triển khai mã nguồn lần sau, cấu hình phải giữ cả binding R2 này, D1 `BREWPOS_DB` và tài nguyên Admin Web hiện có.
4. Chạy thử bằng SQLite **dữ liệu mẫu**: đóng ca, kiểm tra object mới trên R2, hash và trạng thái trên POS/Admin, rồi khôi phục vào tệp SQLite mới. Đối chiếu số đơn, ID sự kiện và tổng tiền mẫu.
5. Xác nhận chính sách giữ 30 ngày chỉ xóa bản cũ sau khi bản mới đã tải lên thành công và luôn giữ bản mới nhất. Kiểm tra chi phí/budget alert trong Cloudflare.

Không dùng API key SePay cho R2. Với Worker, R2 được kết nối bằng bucket binding của Cloudflare. Việc R2 đã kích hoạt và có bucket **chưa đồng nghĩa sao lưu đang chạy**.

Trước khi dùng tiền thật, hoàn tất nghiệm thu chủ quán theo `docs/OPERATIONS_BP32.md` và `docs/PILOT_CHECKLIST_BP32.md`.
