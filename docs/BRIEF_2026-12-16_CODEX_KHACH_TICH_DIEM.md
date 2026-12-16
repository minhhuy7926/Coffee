Việc mới từ Claude (16/12, 20:00) — chủ quán yêu cầu: Quản trị POS phải quản lý được danh sách tài khoản tích điểm của khách theo SĐT. Antigravity đang làm phần tạo bàn (AdminTablesPanel) — đừng đụng phần đó.

Bối cảnh đã có (đọc trước): docs/reports/CLAUDE_POS_TABLES_LOYALTY_INAPP_2026-12-16.md. Claude đã làm src-tauri/src/cloud_admin_tables.rs (phiên Admin Web trong bộ nhớ, CloudAdminSessions, hàm call_tables dùng chung, map_cloud_error), 7 lệnh cloud_admin_* trong lib.rs, src/data/tables/cloudAdminTablesService.ts (CloudAdminLoyaltyService), src/components/admin/AdminLoyaltyRulesPanel.tsx (Quản trị → Tích điểm: đăng nhập Cloud + quy tắc). API Cloud đã chạy production, KHÔNG cần sửa Worker (apps/cloud-api/src/loyalty.ts):
- GET /api/v1/admin/loyalty/customers?q= (q = SĐT hoặc tên, tối đa 60 ký tự; SĐT trả về đã che)
- GET /api/v1/admin/loyalty/customers/:id (chi tiết + lịch sử điểm)
- POST /api/v1/admin/loyalty/customers/:id/reveal (xem SĐT đầy đủ, có ghi audit)
- POST /api/v1/admin/loyalty/adjustments {customer_id, points ≠ 0 trong ±100000, reason 5–200 ký tự, idempotency_key 8–64 [A-Za-z0-9_-]}

Việc cần làm:
1. Rust: thêm vào cloud_admin_tables.rs các hàm list_loyalty_customers, get_loyalty_customer, reveal_loyalty_phone, adjust_loyalty_points (dùng lại call_tables, require_role ADMIN, kiểm tra đầu vào giống Worker, thông báo lỗi tiếng Việt; idempotency_key sinh 1 lần cho mỗi lần bấm) + lệnh Tauri tương ứng trong lib.rs + unit test.
2. Giao diện: thêm mục "Khách tích điểm" trong Quản trị (file mới src/components/admin/AdminLoyaltyCustomersPanel.tsx + test; thêm 1 mục menu trong DesktopAdminShell.tsx ngay sau "Tích điểm"; thêm hàm vào cloudAdminTablesService.ts). Gồm: ô tìm theo SĐT/tên, bảng khách (tên, SĐT đã che, số điểm, lần mua gần nhất), mở chi tiết xem lịch sử điểm, nút "Hiện SĐT", cộng/trừ điểm bắt buộc lý do và có hộp xác nhận. Dùng chung phiên Cloud (đã đăng nhập ở Quản lý bàn/Tích điểm thì không hỏi lại). Đủ trạng thái loading/empty/error, chỉ dùng token trong design-system/tokens.css, icon Lucide, vùng chạm >= 44px, ít chữ (chủ quán chê nhiều chữ).
3. Kiểm chứng thật: mở rộng apps/cloud-api/test/e2e/posTablesAdmin.e2e.mjs + src-tauri/tests/tables_admin_worker_e2e.rs (Worker cục bộ, dữ liệu thử) cho tìm khách, hiện SĐT, cộng/trừ điểm, thiếu lý do bị chặn. Hiện 24/24 PASS.
4. Phụ: xử lý 1 warning compile của lib.

Quy tắc: đọc bản mới nhất trước khi sửa file dùng chung (lib.rs, DesktopAdminShell.tsx), chỉ thêm, không xóa; không đổi nghiệp vụ tiền, schema SQLite/D1, đồng bộ, RBAC; không deploy, không push; không tắt app POS đang mở; không đưa SĐT thật/token/mật khẩu vào log hoặc báo cáo. Xong chạy cargo test (hiện 82/82), npx vitest run (107/107), npx tsc, rồi ghi kết quả vào docs/reports/CODEX_2026-12-16.md.
