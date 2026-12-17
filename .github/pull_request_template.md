<!--
Tiêu đề PR theo Conventional Commits, ví dụ:
  feat(admin-web): thêm bộ lọc ca chờ duyệt
  fix(pos-desktop): sửa làm tròn tiền thối
  docs: cập nhật hướng dẫn cài đặt
Xem CONTRIBUTING.md. Các dòng hướng dẫn trong khối chú thích như thế này không hiện ra khi đăng PR.
-->

## Tóm tắt

<!-- 2–4 câu: PR này làm gì. -->

## Bối cảnh

<!-- Vì sao cần thay đổi: lỗi gặp phải, yêu cầu của chủ quán, issue liên quan (Closes #123). -->

## Thay đổi

<!-- Liệt kê theo nhóm: tệp thêm, sửa, xóa và lý do. -->

-

## Cách đã kiểm tra

<!-- Ghi lệnh đã chạy và kết quả, ví dụ "npm run test: 121/121". Bỏ dòng không liên quan. -->

- [ ] `apps/pos-desktop`: `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build`
- [ ] `apps/pos-desktop/src-tauri`: `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test`
- [ ] `apps/admin-web`: `npm run typecheck`, `npm run test`
- [ ] `apps/cloud-api`: `npm run test`
- [ ] Thử tay trên giao diện (ghi màn hình và độ phân giải đã xem)

## Ảnh giao diện

<!-- Bắt buộc nếu đổi giao diện: 1280×720, 1366×768, 1920×1080, 2560×1440; trang quản trị thêm 390×844. Chỉ dùng dữ liệu mẫu. -->

## Rủi ro và cần chủ quán duyệt

<!-- Đánh dấu nếu PR chạm vào các phần dưới đây. Theo AGENTS.md, các phần này cần chủ quán duyệt trước khi gộp. -->

- [ ] Nghiệp vụ bán hàng, ca, hoàn tiền
- [ ] Công thức tiền: doanh thu, giảm giá, điểm, tiền thối
- [ ] Cấu trúc SQLite hoặc migration D1 (migration mới bắt đầu từ `0020`)
- [ ] Đồng bộ Cloudflare, sao lưu, khôi phục
- [ ] Phân quyền và đăng nhập (RBAC)
- [ ] Deploy lên Cloudflare thật
- [ ] Không chạm phần nào ở trên

## Ghi chú cho người review

<!-- Điểm cần xem kỹ, việc còn lại, hoặc những gì chưa kiểm chứng được. -->
