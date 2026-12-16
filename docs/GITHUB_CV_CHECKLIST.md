# Cập nhật repo GitHub CV — việc còn lại trước khi push

Repo công khai: `https://github.com/minhhuy7926/Coffee`.
Bản clone trên máy: `C:\Users\huydz\Documents\Codex\2026-12-01\oke-x20\outputs\BrewPOS-GitHub-2026-12-04`.
Commit mới nhất đã push: `cc701d2` (04/12/2026).

## Đã làm ngày 16/12/2026 (Claude)

- **Rà toàn bộ lịch sử commit đã công khai:**
  - Không có file `.sqlite`, `.db`, `.env`, file credentials hay cấu hình Cloudflare riêng.
  - Có 7 chỗ khớp mẫu bí mật, và cả 7 đều là báo động nhầm:
    - đoạn mã bỏ phần đầu và cuối PEM
    - dữ liệu giả trong test (`coffee123`, số điện thoại mẫu)
    - mã đọc token SePay, không có giá trị token
    - script in biến `$adminToken` ra file trên máy người chạy
- **Ảnh món trong `photodata/` là ảnh AI minh họa** (ghi trong `photodata/README.md`).
- **README trong bản clone đã cập nhật**, chưa commit:
  - sơ đồ kiến trúc
  - đăng nhập Cloud mới
  - tích điểm
  - liên kết hướng dẫn iPhone

## Còn phải làm, theo thứ tự

1. **Chờ báo cáo của Codex và Antigravity** trong `docs/reports/`. Không chụp snapshot khi hai bên đang sửa dở.
2. **Làm mới snapshot từ `D:\Projects\quanLyCofffee` sang bản clone:**
   - Không chép: `node_modules`, `target`, `dist`, `.wrangler`, `*.sqlite*`, `*.db`, `.env*`, `*credentials*`, `wrangler.free.jsonc`, `ios/App/Pods`.
   - Giữ `.gitignore` hiện có của repo.
3. **Quyết định về `.agents/skills/`.**
   - Hiện thư mục này đã công khai. Trong 4 bộ skill của bên thứ ba, chỉ `impeccable` có file LICENSE.
   - **Đề xuất:** bỏ thư mục này khỏi repo công khai và chỉ ghi tên các skill trong `AGENTS.md`. Hoặc kèm đủ giấy phép của từng bộ.
4. **Ảnh chụp mới theo giao diện B, chỉ dùng dữ liệu mẫu:**
   - POS: bán hàng, Order Rail tối, chờ QR
   - Admin: tổng quan, khách hàng
   - iPhone: tổng quan
   - Không chụp số liệu thật của quán.
5. **Cập nhật `PORTFOLIO_STATUS.md`** bằng số test thật của lần chạy cuối. Phân biệt PASS, UNVERIFIED và BLOCKED.
6. **Chạy lại bước rà bí mật trên toàn bộ file sẽ commit**, rồi xem `git diff --stat`.
7. **Chủ dự án duyệt nội dung, rồi mới commit và push.** Push là công khai nội dung nên cần chủ dự án đồng ý rõ ràng. Không ghi trong README là "sẵn sàng bán" khi chưa thử máy in và chưa chạy pilot thật.
