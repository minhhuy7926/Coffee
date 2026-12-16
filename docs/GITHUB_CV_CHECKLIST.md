# Repo GitHub CV — trạng thái

Repo công khai: `https://github.com/minhhuy7926/Coffee`. Thư mục `D:\Projects\quanLyCofffee` giờ là bản checkout của repo, nhánh `main`.

## Đã làm ngày 17/12/2026 (Claude)

- **Gộp mã bên Mac.** Bên Mac đẩy nhánh `mac/admin-web-sync` (PR #2). Bản Admin Web bên Mac được lấy làm bản chính.
- **Đẩy toàn bộ dự án Windows (PR #1).** Gộp vào `main` bằng merge commit `88d0977`. PR #2 tự chuyển sang Merged.
- **Rà bí mật trước khi đẩy:**
  - Không có `.env`, SQLite hay cấu hình Cloudflare riêng.
  - Token và số điện thoại trong test đều là dữ liệu giả.
  - Giữ `.gitignore` của repo.
- **README viết lại** theo hiện trạng, kèm danh sách việc chưa nghiệm thu. Không ghi "sẵn sàng bán".
- **8 ảnh mới** trong `screenshots/`, chụp bằng dữ liệu mẫu (`?demoPosOrder`, `?demoShift`, `?demoCloseShift`, `?demoAdminDesktop`, `?demoAdmin`).
- **`PORTFOLIO_STATUS.md`** cập nhật số test ngày 17/12.
- **Sửa để CI Windows chạy qua:** lint, `cargo fmt`, clippy. Không đổi logic.
- **Giấy phép các skill trong `.agents/skills/`.** Ba bộ có giấy phép đi kèm, được giữ trên repo:
  - `frontend-design`: Apache-2.0;
  - `impeccable`: Apache-2.0;
  - `ui-ux-pro-max`: MIT.

  Bộ `web-design-guidelines` (nguồn `vercel-labs/web-interface-guidelines`) không kèm giấy phép, nên đã bỏ khỏi repo công khai và thêm vào `.gitignore`. Trên máy vẫn giữ nguyên để các agent dùng. Lịch sử Git cũ vẫn còn bản đã đăng trước đây.
- **Đường dẫn máy trong `docs/`.** Đổi `C:\Users\<tên>` thành `%USERPROFILE%` (hoặc `$env:USERPROFILE` trong lệnh PowerShell).

## Còn lại

1. **Xem kết quả CI** của commit `22ba55f` và `88d0977` ở tab Actions. Nếu đỏ thì sửa bằng một nhánh mới và PR mới.
2. **Trước mỗi lần push**, chạy đủ các bước CI trên máy:
   - `npm run lint`, `npm run typecheck`, `npm run test` và `npm run build` trong `apps/pos-desktop`;
   - `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings` và `cargo test` trong `src-tauri`.
