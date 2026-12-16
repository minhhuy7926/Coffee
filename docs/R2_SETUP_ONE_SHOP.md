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

## Bật R2 thật từ máy phát triển (PowerShell)

Thực hiện trên **dự án gốc ở D:**. Chỉ chạy bước áp dụng migration và triển khai sau khi các lệnh kiểm tra đều thành công và chủ quán đã rà soát thay đổi production. Tài liệu nghiệm thu của dự án yêu cầu `DUYET BP-32` trước khi xác nhận vận hành production.

```powershell
Set-Location "D:\Projects\quanLyCofffee"
npm --prefix .\apps\admin-web ci
npm --prefix .\apps\admin-web run build
npm --prefix .\apps\cloud-api ci
npm --prefix .\apps\cloud-api run typecheck
npm --prefix .\apps\cloud-api test
Set-Location .\apps\cloud-api
npx wrangler whoami
```

Nếu `whoami` chưa đăng nhập đúng tài khoản Cloudflare, chạy `npx wrangler login` rồi `whoami` lại. Nếu bất kỳ lệnh test hoặc build nào lỗi, dừng và xử lý lỗi trước khi thay đổi D1.

```powershell
npx wrangler d1 migrations list BREWPOS_DB --remote --config wrangler.free.jsonc
npx wrangler d1 time-travel info BREWPOS_DB --config wrangler.free.jsonc
New-Item -ItemType Directory -Force "D:\BrewPOS-Private" | Out-Null
npx wrangler d1 export BREWPOS_DB --remote --output "D:\BrewPOS-Private\brewpos-d1-before-r2.sql" --config wrangler.free.jsonc
```

Lệnh `migrations list` phải liệt kê **0011–0015**; nếu khác, dừng kiểm tra. Ghi lại bookmark D1 do Time Travel in ra. Tệp SQL xuất ra chứa dữ liệu quán dạng chưa mã hóa: cất riêng, không đưa lên GitHub. `wrangler.free.jsonc` là tệp cấu hình riêng đã chuẩn bị trên D, có cả D1 `BREWPOS_DB`, R2 `BREWPOS_BACKUPS`, và thư mục assets Web Admin. Nếu thiếu bất kỳ binding nào, dừng kiểm tra.

Sau khi nghiệm thu các bước trên:

```powershell
npx wrangler d1 migrations apply BREWPOS_DB --remote --config wrangler.free.jsonc
npx wrangler d1 execute BREWPOS_DB --remote --command "SELECT name FROM sqlite_master WHERE type='table' AND name='cloud_backups';" --config wrangler.free.jsonc
npx wrangler deploy --config wrangler.free.jsonc
```

Kết quả truy vấn phải có `cloud_backups`. Giữ URL Worker hiện ra sau deploy; mở `<URL Worker>/health` để kiểm tra phản hồi. Kiểm tra trong Cloudflare Dashboard rằng Worker vẫn có cả D1 và R2 binding. Lệnh deploy cũng tải assets từ `apps/admin-web/dist`, nên cần build Admin Web trước. Các lệnh Wrangler và `--remote` theo [tài liệu D1](https://developers.cloudflare.com/d1/wrangler-commands/) và [tài liệu Workers](https://developers.cloudflare.com/workers/wrangler/commands/workers/).

## Kiểm tra một bản sao lưu thật

1. Dùng **dữ liệu thử** trên POS, không lấy đơn tiền thật làm lần thử đầu. Trong Admin POS, vào **Đồng bộ dữ liệu Cloud**, giữ URL Worker và mã kết nối thiết bị đang dùng, bật tự động đồng bộ nền nếu cần.
2. Vào **Sao lưu và phục hồi**. Nhập thư mục sao lưu đã tạo trên ổ dự phòng; nhập mật khẩu khôi phục tối thiểu 12 ký tự tại **Bật mã hóa lần mở này**. Mật khẩu cần nhập lại mỗi lần mở POS và cất ngoại tuyến.
3. Mở rồi đóng một ca thử. Đợi chu kỳ đồng bộ khoảng 60 giây, bấm **Làm mới** trong màn sao lưu. Chỉ coi thành công khi hiện **Cloud đã xác nhận bản sao** và có mã bản sao.
4. Trong Cloudflare Dashboard, mở bucket riêng và kiểm tra object `backups/<deviceId>/<backupId>.sqlite.enc`. Kiểm tra D1 có bản ghi tương ứng trong `cloud_backups`. Nếu chỉ có tệp trên máy hoặc R2 rỗng, chưa đạt.
5. Tải object mã hóa từ R2 về máy. Trong POS, dùng **Kiểm tra giải mã** với tệp vừa tải, mật khẩu khôi phục và một đường dẫn SQLite **mới**. Đối chiếu số bút toán, đơn và tổng tiền thử. Không ghi đè tệp dữ liệu đang chạy.

Dữ liệu trên R2 là SQLite **đã mã hóa**. Cloudflare binding đảm nhiệm quyền ghi bucket; không đưa API token R2 hoặc khóa SePay vào POS hay GitHub. Chế độ giữ 30 ngày chỉ nên xác nhận sau khi thử bản mới tải lên thành công và kiểm tra bản mới nhất còn nguyên.

## Đưa bản CV lên GitHub

Bản Git đã chuẩn bị riêng tại `%USERPROFILE%\Documents\Codex\2026-12-01\oke-x20\outputs\BrewPOS-GitHub-2026-12-04`. Tạo một repository **rỗng** trên GitHub (không tạo sẵn README/License), rồi chạy PowerShell:

```powershell
Set-Location "$env:USERPROFILE\Documents\Codex\2026-12-01\oke-x20\outputs\BrewPOS-GitHub-2026-12-04"
git status --short
git remote add origin https://github.com/USER/BrewPOS.git
git push -u origin main
```

Thay `USER` bằng tên tài khoản GitHub và sửa URL nếu đặt tên repo khác. Trước khi push, `git status --short` phải trống; kiểm tra `git ls-files` không có `wrangler.free.jsonc`, `.env`, `.dev.vars`, `.sqlite`, tệp SQL export, hoặc mật khẩu. Repo hiện có `PORTFOLIO_STATUS.md` ghi rõ R2 chưa nghiệm thu; sau khi hoàn tất thử upload và giải mã thật, cập nhật báo cáo với bằng chứng thực tế rồi mới mô tả tính năng R2 là đã hoạt động trong CV.
