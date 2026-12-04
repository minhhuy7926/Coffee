# BrewPOS V1 — Nhật ký Quyết định Kiến trúc & Điểm Chờ Phê duyệt (`DECISIONS.md`)

- **Phiên bản tài liệu:** `1.0 (BP-01 Draft — Awaiting Owner Acceptance)`
- **Ngày lập:** `2026-11-30 (+07:00)`
- **Tài liệu liên quan:** [`REQUIREMENTS.md`](REQUIREMENTS.md) · [`BUSINESS_RULES.md`](BUSINESS_RULES.md) · [`ARCHITECTURE.md`](ARCHITECTURE.md) · [`PAYMENT_FLOW.md`](PAYMENT_FLOW.md) · [`PRINTING_ARCHITECTURE.md`](PRINTING_ARCHITECTURE.md) · [`AGENTS_MERGE_PROPOSAL.md`](AGENTS_MERGE_PROPOSAL.md)

---

## 1. Các Quyết định Đã Chốt (`LOCKED`)

| Mã ADR | Quyết định | Lý do & Hệ quả kiến trúc | Trạng thái |
|---|---|---|---|
| **ADR-001** | **Phạm vi V1: 1 cửa hàng, 1 POS Windows chính, 1 Admin Web, 2 vai trò (`STAFF`/`ADMIN`)** | Giữ kiến trúc tinh gọn, tập trung độ tin cậy tài chính offline-first; loại trừ SaaS/multi-tenant, đa chi nhánh, Super Admin, BOM kho sâu, Loyalty và HĐĐT khỏi V1. | **LOCKED** (theo phê duyệt scope BP-01) |
| **ADR-002** | **Kiến trúc đa nền tảng `macOS Dev → Windows CI → Windows 10/11 x64 Production`** | Phát triển và test unit/SQLite/UI trên `MACOS_DEV` (Apple Silicon) không cần Windows SDK/MSVC tại chỗ; kiểm tra build trên `WINDOWS_CI` (`windows-latest`); bắt buộc kiểm chứng thực tế trên `WINDOWS_REAL` trước phát hành. | **LOCKED** (theo phê duyệt BP-00 `30/11/2026`) |
| **ADR-003** | **Tiền tệ `INTEGER VND` & Sổ cái bất biến (`Immutable Ledger`) trong SQLite (`WAL + FULL`)** | Loại bỏ sai số dấu phẩy động; mọi thanh toán lưu nguyên tử Order Snapshot + ConfirmedPayment + Ledger + SyncOutbox + PrintJob; không sửa/xóa dòng đã thu tiền, hoàn tiền bằng sự kiện bù trừ. | **LOCKED** |
| **ADR-004** | **Hai phương thức thanh toán chính (`CASH` + `BANK_TRANSFER_QR`) & Tự động in hóa đơn sau `COMMIT`** | Cash chạy offline 100%; QR chỉ `CONFIRMED` qua webhook đã xác thực từ Provider trên Worker hoặc `ADMIN_MANUAL`; Printer Service tách khỏi Payment Service qua `print_jobs` bền vững (`PRINT_UNKNOWN` khi crash). | **LOCKED** |
| **ADR-005** | **Múi giờ kế toán `Asia/Ho_Chi_Minh` (`UTC+07:00`) & Cloud Cloudflare Workers + D1 Free (+ R2 tùy chọn)** | Thống nhất ranh giới ngày báo cáo/ca làm việc; tối ưu batch sync, pagination, index để vận hành ổn định trong hạn mức Free-tier và sẵn sàng nâng cấp Paid nếu cần. | **LOCKED** |
| **ADR-006** | **Bảo toàn Design System & 4 Skills hiện có** | Giữ nguyên `DESIGN_SYSTEM.md`, `UI_GUIDELINES.md`, `design-system/tokens.*`, `Be Vietnam Pro`, `JetBrains Mono`, Lucide SVG, chế độ Operate (`#1D4ED8`, `44×44px`, `:focus-visible`, `tabular-nums`), không chạy launcher/hooks Impeccable. | **LOCKED** |

---

## 2. Các Quyết định Chờ Chủ dự án Phê duyệt (`PENDING_OWNER_DECISION` / `PROPOSED`)

Các mục dưới đây được thiết kế mở sau interface/cấu hình tại `BP-01` và **chưa tự khóa cứng** cho tới khi bạn chọn phương án chính thức:

| Mã ADR | Chủ đề cần chốt | Đề xuất mặc định (`PROPOSED`) | Tác động nếu chưa chốt |
|---|---|---|---|
| **ADR-007** | **Payment Provider chính thức cho QR** (`SePay`, `payOS`, hoặc nhà cung cấp khác) | Dùng **Payment Provider Adapter** trừu tượng hóa phía Cloudflare Worker; đánh giá ngân hàng hỗ trợ, phí, webhook signature, API query status và tính tương thích Workers trước khi chọn ở Phase 3. | **Không** chặn Phase 0–2 (`CASH` & SQLite); cần chốt trước `BP-17`/`BP-18`. |
| **ADR-008** | **Ngân hàng & Tài khoản nhận chuyển khoản** | Tách ra cấu hình phía Cloud Worker (`Secrets` / cấu hình tài khoản nhận đã duyệt), không hardcode trong code hay frontend. | Cần trước khi thử nghiệm QR thật / sandbox ở Phase 3. |
| **ADR-009** | **Chính sách Xác nhận Thủ công QR (`ADMIN_MANUAL`) khi lỗi webhook** | Cho phép **chỉ `ADMIN`** (xác thực lại PIN/Mật khẩu + nhập lý do bắt buộc + audit log + gắn nhãn `ADMIN_MANUAL` + cảnh báo rủi ro rõ ràng). Chủ quán chọn: **Cho phép có kiểm soát** hoặc **Cấm hoàn toàn** (chờ webhook/API query). | Cần chốt trước triển khai nghiệp vụ thanh toán QR. |
| **ADR-010** | **Chính sách Hoàn tiền & Hủy đơn (`Refund & Void Policy`)** | Hủy đơn chưa thu tiền (`OPEN`): `STAFF` được phép; Hoàn tiền đơn `PAID`: **chỉ `ADMIN`**, hỗ trợ hoàn toàn phần qua sự kiện bù trừ (`REFUND`). Cần chủ quán chốt: có cần hoàn một phần (partial refund) trong V1 không, và hạn mức giảm giá tối đa của `STAFF` là bao nhiêu? | Cần chốt trước `BP-11` / `BP-25`. |
| **ADR-011** | **Mẫu Máy in nhiệt, Khổ giấy & Driver dự kiến (`58mm` vs `80mm`)** | Mặc định hỗ trợ cấu hình **80mm** (và 58mm) qua Windows Print Spooler / ESC-POS; cần biết model máy in thực tế tại quán (USB/LAN, hỗ trợ UTF-8 hay in raster) để kiểm thử ở `BP-14`. | Có thể phát triển giao diện & hàng đợi in trước, nhưng phải kiểm chứng trên phần cứng thật ở `WINDOWS_REAL`. |
| **ADR-012** | **Cơ chế hạch toán Giao dịch đến muộn sau Chốt ca / Đã trả Tiền mặt** | Giao dịch QR đến muộn không sửa ngược tổng ca đã chốt; ghi nhận vào đối soát (`LATE_AFTER_SHIFT_CLOSE` / `LATE_DUPLICATE_TRANSFER`) theo ngày xác nhận thực tế, kèm liên kết `order_id` gốc. | Cần xác nhận quy ước kế toán quán (theo ngày tiền về hay ngày tạo đơn). |
| **ADR-013** | **Lịch Backup, Thời gian lưu giữ & Vị trí Ổ đĩa Backup thứ hai** | Local SQLite Online Backup mỗi **15 phút** sang ổ đĩa vật lý thứ 2 (giữ 7 ngày / 96 bản gần nhất); Cloud backup hằng ngày lên R2 nếu được cấu hình; kiểm thử restore định kỳ trước khi go-live. | Cần xác nhận ổ đĩa thứ 2 trên máy POS Windows và việc có bật R2 hay không (Phase 5). |
| **ADR-014** | **Hợp nhất `AGENTS.md` theo [`AGENTS_MERGE_PROPOSAL.md`](AGENTS_MERGE_PROPOSAL.md)** | Xem xét và phê duyệt 4 điểm dung hòa đã đề xuất ở `BP-00` (routing skill theo từng BP, điều kiện Python 3, ưu tiên Lucide/tokens BrewPOS, cấm mọi launcher/binary Impeccable đa nền tảng). | Chưa sửa `AGENTS.md` cho tới khi bạn duyệt riêng. |
| **ADR-015** | **Đề xuất bổ sung `TC-PAY-01..19` & nhãn `MACOS_DEV`/`WINDOWS_CI`/`WINDOWS_REAL`** | Giữ nguyên 100 TC chính thức trong `TEST_MATRIX.md`; xem xét duyệt sáp nhập bộ `TC-PAY` trong [`PAYMENT_TEST_PROPOSAL.md`](PAYMENT_TEST_PROPOSAL.md) và cập nhật nhãn môi trường vào `TEST_STRATEGY.md` ở tác vụ được cấp quyền riêng. | Các TC mới tạm ở trạng thái `PROPOSED` / `NOT_RUN`. |
