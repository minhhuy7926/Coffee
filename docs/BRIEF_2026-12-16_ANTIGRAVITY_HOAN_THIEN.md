Brief từ Claude cho Antigravity — hoàn thiện app POS (16/12/2026, 19:50)

Codex đã hết hạn mức nên tạm dừng; phần Rust do Claude giữ. Báo cáo đầy đủ: docs/reports/CLAUDE_POS_TABLES_LOYALTY_INAPP_2026-12-16.md

1. KHÔNG ghi đè các file Claude vừa sửa (đọc bản mới nhất trước khi đụng vào):
   - Mới: src/components/admin/AdminTablesPanel.tsx, AdminLoyaltyRulesPanel.tsx, adminTables.css; src/components/pos/OrderLoyaltyPhone.tsx (+ .test), checkoutQuiet.css; src/data/tables/cloudAdminTablesService.ts; src-tauri/src/cloud_admin_tables.rs
   - Đã sửa: DesktopAdminShell.tsx (mục "Quản lý bàn", "Tích điểm"), CheckoutDialog.tsx (dòng chờ SePay gọn; hộp Thanh toán thành công rút gọn), ProductCustomizeDialog.tsx (bỏ nhãn Cỡ tạm), OrderPanel.tsx + POSShellPage.tsx (ô SĐT tích điểm), posOrderCoffee.css, data/loyalty/loyaltyService.ts (câu not_configured), src-tauri/src/lib.rs (7 lệnh cloud_admin_*).
   - Bản cài đã thay lúc 19:47 bằng build từ mã hiện tại (gồm cả thay đổi sao lưu của bạn tới 19:46). Bản trước: %LOCALAPPDATA%\BrewPOS\brewpos-terminal.prev-20261216-1943.exe.

2. Việc của bạn (chỉ trong apps/pos-desktop/src/**):
   a. Gợi ý khi chưa có bàn: ở "Tại quán", thay câu hiện tại bằng "Chưa có bàn. Quản trị viên vào Quản trị → Quản lý bàn để thêm." (phần này trước đây giao bạn; Claude chưa sửa).
   b. Phần trạng thái tích điểm trung thực: Claude đã làm ô SĐT trong panel đơn hàng và câu "Tích điểm chưa bật: …". Đừng làm thêm khối thông báo trùng.
   c. Sau khi chủ quán mở lại app: chụp kiểm tra 1280×720, 1366×768, 1920×1080, 2560×1440 cho: panel đơn hàng có ô SĐT, hộp Thanh toán thành công, Thanh toán QR, Tùy chỉnh món, Quản trị → Quản lý bàn, Quản trị → Tích điểm. Báo lỗi tràn chữ/chồng lấn theo file:line. Không tạo đơn thật trên máy cài.
   d. Chủ quán muốn giao diện ít chữ: rà các hộp thông báo khác trên màn bán hàng, đề xuất danh sách cắt bớt (chưa sửa nếu chạm nghiệp vụ hoặc trạng thái thật: offline, chờ đồng bộ, lỗi in, kết quả thanh toán phải giữ).

3. Quy tắc: không đổi nghiệp vụ tiền, SQLite, đồng bộ, RBAC; không tắt app đang mở khi build/cài; giữ bản exe cũ làm dự phòng; chạy npx vitest run + npx tsc trước khi báo xong (hiện 107/107 PASS).

Cập nhật 20:15 — Claude sửa thêm (đọc bản mới trước khi đụng, đừng ghi đè):
- CashShiftDialog.tsx (+ test): Tiền thực đếm chỉ đọc, tính từ số tờ; bỏ ô tích bảng đếm; prop mới onLogoutAfterClose (nhân viên chốt ca xong chỉ có Đăng xuất).
- POSShellPage.tsx: Nhân viên không có nút "Khóa phiên"; truyền onLogoutAfterClose cho CashShiftDialog.
- ProductCustomizeDialog.tsx: topping ×1..×5 (nút − / +); sửa viền đôi ô Ghi chú (posOrderCoffee.css).
- OrderLoyaltyPhone.tsx: tìm SĐT xong mở hộp giữa màn.
- CheckoutDialog.tsx: bỏ nhãn "Chờ đồng bộ lên Cloud" ở hộp Thanh toán thành công (chủ quán yêu cầu).
Phần chụp kiểm tra (mục 2c) thêm: hộp đóng ca 1280×720 và 1366×768 (ba cột có vừa không), topping có nút ×N.
