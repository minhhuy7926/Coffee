# Deploy BP-17 + tích điểm + đơn 0 ₫ lên Cloudflare (Claude, 16/12/2026)

- **Chủ quán đã duyệt:** gõ `DUYET BP-17` trong phiên Claude Code.
- **Deploy:** Worker `brewpos-api-free` kèm Admin Web, D1 `brewpos-free`.
- **Không push GitHub.** POS trên máy không bị thay đổi.

## Phiên bản đã deploy

| Thành phần | Phiên bản |
|---|---|
| Worker version ID | `d227983b-2810-4210-8e46-2a557d779875` |
| Wrangler | 4.169.1 |
| `apps/cloud-api/src/index.ts` | `b49cf87d5533` |
| `apps/cloud-api/src/sync.ts` | `79fa49ef33a2` |
| `apps/cloud-api/src/loyalty.ts` | `5732e8dfcdef` |
| `apps/cloud-api/src/adminPassword.ts` | `30cd0f5319f6` |
| `apps/cloud-api/src/auth.ts` | `9c510a8eb66b` |
| `migrations/0017_loyalty.sql` | `80fbd2e46a52` |
| `migrations/0018_zero_total_orders.sql` | `288103b62206` |
| Admin Web | build `vite` lúc 18:10, 33 file tài nguyên |

## Các bước và kết quả

| # | Bước | Kết quả |
|---|---|---|
| 1 | Test trước deploy | Admin Web: typecheck PASS, 25/25. Worker: typecheck PASS, 30/30 (chi tiết bên dưới). Rust 74/74 (chạy trước đó trong ngày). POS → Worker: 36/36 và 15/15. |
| 2 | Đóng gói thử (`deploy --dry-run`) | Hợp lệ, 193,94 KiB |
| 3 | Kiểm tra migration chưa áp trên production | Đúng hai: `0017_loyalty.sql`, `0018_zero_total_orders.sql` |
| 4 | Xuất bản sao D1 | `C:\Users\huydz\Documents\BrewPOS-backups\d1-brewpos-free-before-0017-0018-20261216-181404.sql`, 52.549 byte, SHA-256 bắt đầu `db6735cd51f3fd29`. Có 7 đơn, 7 sự kiện, 7 dòng sổ tiền, 0 bàn. **Để ngoài thư mục dự án vì chứa dữ liệu quán; không đưa lên GitHub.** |
| 5 | Áp migration lên D1 production | 0017 ✅, 0018 ✅ |
| 6 | Đối chiếu sau migration | 7 đơn, 7 sự kiện, 7 dòng sổ tiền, tổng 416.000 ₫ (khớp 374.000 tiền mặt + 42.000 QR trên POS). 0 lỗi khóa ngoại, 8 chỉ mục, không còn bảng tạm `migration_0018_*`, `schema_version` vẫn 9. |
| 7 | Deploy Worker + Admin Web | Thành công |
| 8 | Kiểm tra sau deploy, không dùng token | `/health` 200, schema 9. `/` trả trang Admin. Các đường `/api/v1/devices/self/loyalty/rules`, `/api/v1/admin/loyalty/rules`, `/api/v1/tables` trả 401 khi thiếu đăng nhập (đường có tồn tại). Đường lạ trả 404. |
| 9 | POS đang cài | Hàng đợi: 7/7 `CLOUD_ACKNOWLEDGED`. Kéo bàn không lỗi. Chưa có quy tắc tích điểm vì chủ quán chưa đặt. |

**Chi tiết test Worker trước deploy:**
- Lượt chạy toàn bộ được 27/30, do máy đang rất tải (Antigravity build song song).
- Ba test hỏng đều vì một lệnh wrangler chạy quá giới hạn (`ETIMEDOUT`), không phải kết quả kiểm tra sai.
- Chạy lại riêng: auth 2/2 và BP19 đạt. BP16 lần đầu gặp lỗi sập wrangler đã biết, lần sau đạt.
- Không test nào bị bỏ qua hay nới kết quả mong đợi.

## Việc chủ quán cần làm

1. **Đăng nhập Admin Web** rồi tự đổi mật khẩu bằng chức năng đổi mật khẩu. Mật khẩu cũ từng lộ trong ảnh chụp.
2. Vào **Quản lý bàn** → **Thêm bàn**, tạo các bàn của quán. POS tự nhận.
3. Vào **Khách hàng** → **Quy tắc tích điểm**, lưu quy tắc B: 1 điểm cho mỗi 10.000 ₫, 1 điểm = 500 ₫, đổi tối thiểu 20 điểm, tối đa 100%, hạn 12 tháng. POS nhận quy tắc ở lần mở màn thanh toán kế tiếp.

## Cách quay lại bản cũ nếu cần

- **Worker:** chạy `wrangler rollback` trong `apps/cloud-api` với cấu hình `wrangler.free.jsonc`, trỏ về phiên bản trước.
  - Lưu ý: D1 đã ở 0018, mà Worker cũ vẫn đọc được các bảng cũ vì 0018 chỉ nới ràng buộc.
- **D1:** dùng bản sao ở bước 4. Khôi phục D1 là thao tác rủi ro cao, cần chủ quán duyệt riêng.

## Trạng thái

| Hạng mục | Trạng thái |
|---|---|
| BP-17: deploy production | **Đã deploy theo lệnh `DUYET BP-17` của chủ quán** |
| Đăng nhập Admin bằng tài khoản thật, đổi mật khẩu | **UNVERIFIED**: bước của chủ quán; Claude không dùng mật khẩu |
| Tích điểm thật trên POS | **UNVERIFIED**: chờ chủ quán đặt quy tắc |
| Mở bàn thật trên POS | **UNVERIFIED**: chờ chủ quán tạo bàn |
| In hóa đơn đơn 0 ₫, máy in, pilot | **UNVERIFIED**: chưa sẵn sàng tuyên bố bán thật |

Các BP rủi ro cao khác vẫn ở `AWAITING_OWNER_ACCEPTANCE`. Claude không tự bắt đầu BP-18 hay bước kế tiếp.
