# BrewPOS V1 — Mô hình Bảo mật & Kiểm soát Truy cập (`SECURITY_MODEL.md`)

- **Phiên bản tài liệu:** `1.0 (BP-01 Draft — Awaiting Owner Acceptance)`
- **Ngày lập:** `2026-11-30 (+07:00)`
- **Tài liệu liên quan:** [`REQUIREMENTS.md`](REQUIREMENTS.md) · [`BUSINESS_RULES.md`](BUSINESS_RULES.md) · [`ARCHITECTURE.md`](ARCHITECTURE.md) · [`PAYMENT_FLOW.md`](PAYMENT_FLOW.md) · [`DECISIONS.md`](DECISIONS.md)

---

## 1. Ma trận Phân quyền (`STAFF` vs `ADMIN`)

**Nguyên tắc bắt buộc:** Kiểm tra quyền (`RBAC`) phải được thực thi ở **tầng Rust backend (POS)** và **tầng Cloudflare Worker API (Cloud)** cho mọi thao tác nhạy cảm. Ẩn/vô hiệu hóa nút trên React UI chỉ mang tính hỗ trợ UX, không phải rào chắn bảo mật.

| Nhóm chức năng / Thao tác | `STAFF` | `ADMIN` | Nơi kiểm tra bắt buộc |
|---|---|---|---|
| Đăng nhập POS, mở/chốt ca của mình | Được phép | Được phép | Rust Backend |
| Tạo/sửa đơn `DRAFT`/`OPEN`, bán hàng, thu tiền mặt `CASH` | Được phép | Được phép | Rust Backend |
| Tạo `PaymentRequest` QR (`BANK_TRANSFER_QR`) | Được phép | Được phép | Rust + Worker API |
| In tự động bill sau `PAID` & In lại hóa đơn (`"BẢN SAO"`) | Được phép | Được phép | Rust Backend + Audit Log |
| Giảm giá đơn hàng | Giới hạn ngưỡng `[PROPOSED]` | Toàn quyền | Rust Backend |
| Hủy đơn chưa thanh toán (`DRAFT`/`OPEN`) | Được phép | Được phép | Rust Backend |
| Hủy / Hoàn tiền đơn đã `PAID` (`REFUND`) | **Cấm (`403`)** | Được phép (yêu cầu xác thực PIN/MK + lý do) | Rust + Worker API |
| Xác nhận thủ công chuyển khoản QR (`ADMIN_MANUAL`) | **Cấm (`403`)** | Được phép (yêu cầu xác thực + lý do + audit) | Rust + Worker API |
| Quản lý menu, chỉnh giá, quản lý nhân viên | **Cấm (`403`)** | Được phép | Worker API + Rust |
| Cấu hình máy in, thông tin cửa hàng, Payment Provider | **Cấm (`403`)** | Được phép | Rust + Worker API |
| Xem báo cáo tổng hợp, xuất CSV/Excel/PDF, cấu hình/chạy Restore | **Cấm (`403`)** | Được phép | Worker API + Rust |

---

## 2. Xác thực, Quản lý Mật khẩu/PIN & Phiên làm việc

- **Xác thực tại POS (`BrewPOS Terminal`):**
  - Hỗ trợ đăng nhập nhanh tại quầy bằng mã nhân viên + **PIN/Mật khẩu** (lưu hash băm an toàn bằng `Argon2id` hoặc `PBKDF2` có salt riêng từng người dùng; **cấm** lưu plain-text hoặc SHA-256 không salt).
  - Các hành động nâng quyền trên POS (Admin hoàn tiền, Admin xác nhận thủ công QR, Admin vào cài đặt/restore) khi đang đăng nhập bằng tài khoản `STAFF` bắt buộc mở hộp thoại xác thực lại PIN/Mật khẩu `ADMIN` ngay tại thời điểm thực hiện (`step-up authentication`).
- **Xác thực trên Web Admin (`BrewPOS Manager`):**
  - Đăng nhập qua HTTPS bằng tài khoản `ADMIN` + mật khẩu mạnh; session token ký chuẩn (`JWT` ngắn hạn hoặc `HttpOnly; Secure; SameSite=Lax` cookie session).
  - Bắt buộc từ chối `401 Unauthorized` khi token hết hạn/sai và `403 Forbidden` khi tài khoản bị khóa hoặc sai vai trò.
- **Quản lý phiên & Khóa màn hình (`Session Lock`):**
  - Cho phép nhân viên khóa nhanh màn hình POS khi rời quầy (`Lock Screen`) không làm mất đơn `OPEN` đang làm việc.
  - Cấu hình tự động khóa màn hình sau khoảng thời gian không thao tác (`[PROPOSED: 15 phút]`).
- **Giới hạn thu hồi quyền khi POS Offline (Explicit Offline Constraint):**
  - Khi `ADMIN` khóa hoặc hạ quyền một tài khoản `STAFF` trên BrewPOS Manager lúc POS đang **mất mạng**, POS cục bộ chưa thể nhận ngay danh sách thu hồi cho tới khi kết nối lại và kéo bản cập nhật quyền mới nhất. Rủi ro này phải được ghi nhận rõ trong tài liệu vận hành.

---

## 3. Bảo mật Thiết bị & Ranh giới Tauri Capabilities

- **Định danh Thiết bị (`Device Identity`):**
  - Máy POS duy nhất được cấp phát `device_id` và cặp khóa/token thiết bị riêng (`device_secret` lưu an toàn cục bộ ở tầng OS/Rust, không hardcode trong bundle frontend).
  - Cloudflare Worker xác thực `device_id` + token thiết bị cho mọi API đồng bộ; thiết bị A không thể mạo danh thiết bị B, và token thiết bị có thể xoay vòng (`token rotation`) hoặc thu hồi từ Admin.
- **Giới hạn Tauri 2 Capabilities (`Least Privilege`):**
  - WebView2 frontend chỉ được gọi danh sách Tauri IPC command được khai báo tường minh (whitelist).
  - **Cấm** cấp quyền đọc/ghi filesystem tùy ý, thực thi shell tùy ý, hoặc chạy SQL thô từ JavaScript/React WebView.
  - Bật CSP nghiêm ngặt trên cửa sổ Tauri; không tải script từ nguồn ngoài không kiểm soát.

---

## 4. Bảo mật Webhook, Quản lý Secrets & Validate Dữ liệu

### 4.1. Bảo mật Payment Webhook (`CRITICAL`)
1. **Không bao giờ tin frontend:** Frontend POS không có quyền gửi yêu cầu tự đánh dấu đơn QR là `PAID` qua cơ chế provider webhook.
2. **Xác thực bắt buộc tại Cloudflare Worker:** Mọi request gửi vào endpoint webhook phải qua bước xác minh chữ ký / HMAC / API secret / cơ chế chính thức do Payment Provider quy định (ví dụ `checksum`/`signature` hoặc `Authorization` header chuẩn provider) trước khi phân tích nghiệp vụ.
3. **Từ chối webhook chưa xác thực:** Request sai chữ ký, thiếu header xác thực hoặc sai cấu trúc trả ngay `401`/`403`, ghi `audit_logs` cảnh báo bảo mật và **tuyệt đối không** tạo hiệu ứng thanh toán.
4. **Kiểm tra chéo 5 thuộc tính giao dịch:** Đối chiếu khớp `payment_ref` (mã đơn/tham chiếu), `amount_vnd` (số nguyên VND chính xác), `currency = 'VND'`, `receiving_account` (đúng tài khoản nhận cấu hình) và trạng thái giao dịch thành công từ provider.
5. **Chống phát lại (`Replay / Idempotency`):** Lưu `provider_tx_id` và `event_id` duy nhất trong D1; webhook gửi lại nhiều lần không cộng doanh thu thêm.

### 4.2. Quản lý Secrets (`Zero Secrets in Frontend & Git`)
- **Cấm tuyệt đối** lưu API key của Payment Provider, Webhook Secret, token thiết bị Admin hay thông tin tài khoản ngân hàng nhạy cảm trong mã nguồn React frontend (`VITE_*`), trong git repository hay trong bản build Tauri client.
- Webhook secret và Provider API key chỉ lưu trong **Cloudflare Workers Secrets** (`wrangler secret`) ở môi trường Edge/Cloud.

### 4.3. Rate Limiting, Input Validation & Audit Logging
- **Rate Limiting:** Áp dụng giới hạn tần suất (rate limit) tại Cloudflare Workers cho endpoint đăng nhập Admin, đăng nhập thiết bị và webhook endpoint (ngăn brute-force PIN/mật khẩu và spam request vượt hạn mức Free-tier).
- **Input Validation:** Xác thực kiểu dữ liệu chặt chẽ ở cả Rust (`serde` + integer bounds checking) và Cloudflare Worker (schema validation) trước khi chạm SQLite/D1; dùng parameterized queries 100% chống SQL injection.
- **Audit Logs (Bất biến):** Ghi đầy đủ mọi hành động nhạy cảm: đăng nhập thành công/thất bại, khóa/mở phiên, mở/chốt ca, hủy đơn, hoàn tiền, xác nhận thủ công `ADMIN_MANUAL`, in lại hóa đơn (`REPRINT`), thay đổi giá/menu, thay đổi cấu hình máy in/backup và từ chối webhook sai chữ ký.
