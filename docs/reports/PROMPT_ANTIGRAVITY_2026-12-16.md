Chủ dự án BrewPOS giao việc qua Claude Code (người điều phối). Bạn phụ trách GIAO DIỆN POS Windows.

1. Đọc trước: AGENTS.md, DESIGN_SYSTEM.md, UI_GUIDELINES.md, design-system/tokens.css và docs/BRIEF_2026-12-16_ANTIGRAVITY_CODEX.md.
2. Làm đúng hai phần "Việc của Antigravity" và "Việc mới của Antigravity: giao diện tích điểm trên POS" trong brief.
3. Chỉ sửa apps/pos-desktop/src/**. Không sửa src-tauri, cloud-api, admin-web, design-system (cần token mới thì ghi đề nghị vào báo cáo).
4. Thư mục không phải git: sao lưu file trước khi sửa, đọc file ngay trước khi sửa, không ghi đè thay đổi của người khác.
5. Không deploy. Không đưa mật khẩu, token, dữ liệu khách thật vào code, log hay ảnh chụp. Không tự coi bước BP rủi ro cao là PASS.
6. Phần tích điểm: gọi đúng tên lệnh Tauri trong brief; trong lúc Codex chưa xong thì dùng mock có cờ tắt; không tự tính điểm ở giao diện. Đơn 0 ₫ (trả hết bằng điểm) đã được chủ quán cho phép: nút chính là "Chốt đơn 0 ₫ (trả bằng điểm)", không mở QR, không nhập tiền khách đưa. Chỉ hiện "Đã chốt" khi backend trả kết quả thành công. Chi tiết ở brief, mục "Đổi điểm trên Order Rail tối".
7. Chạy npx vitest run và npx tsc --noEmit trong apps/pos-desktop; chụp ảnh 1280×720, 1366×768, 1920×1080, 2560×1440.
8. Khi xong, ghi báo cáo theo mẫu cuối brief vào docs/reports/ANTIGRAVITY_2026-12-16.md (file đã sửa, lệnh test + kết quả thật, ảnh, PASS/UNVERIFIED/BLOCKED).
