# Hướng dẫn Kích hoạt OAuth2 App Partner (Mức 1 — Kết nối 1 chạm) cho BrewPOS

Tài liệu này hướng dẫn đội triển khai BrewPOS đăng ký làm **Đối tác tích hợp (App Partner)** với **payOS** hoặc **SePay**, và cấu hình biến bí mật trên `apps/cloud-api` (Cloudflare Worker) để chủ quán sử dụng nút **Kết nối 1 chạm (OAuth2)** ngay trong ứng dụng BrewPOS mà không cần copy/paste khóa thủ công.

---

## 1. Luồng kiến trúc đã tích hợp sẵn

1. Quản trị viên mở **BrewPOS → Cài đặt → Xác nhận chuyển khoản tự động → Kết nối 1 chạm (OAuth2)**.
2. BrewPOS gọi `GET /api/v1/admin/bank-connect/status` (yêu cầu `ADMIN` Bearer token) để kiểm tra xem cổng đối tác trên Cloudflare đã bật hay chưa.
3. Khi bấm **Kết nối payOS / SePay 1 chạm**:
   - BrewPOS gọi `POST /api/v1/admin/bank-connect/start` với `{ "provider": "payos" | "sepay" }`.
   - Cloudflare Worker tạo tham số `state` ký **HMAC-SHA256** có hiệu lực 10 phút (`BANK_CONNECT_STATE_SECRET`), trả về `authorize_url` chính thức của đối tác.
   - BrewPOS mở trình duyệt mặc định (`open_bank_portal_url`, chỉ cho phép HTTPS tới `*.payos.vn` / `*.sepay.vn`).
4. Chủ quán đăng nhập payOS/SePay và bấm **Đồng ý cấp quyền**.
5. Đối tác chuyển hướng về `GET https://<your-cloud-api-domain>/api/v1/bank-connect/callback?code=...&state=...`:
   - Cloudflare Worker xác thực chữ ký & hạn dùng của `state` (từ chối nếu giả mạo/hết hạn).
   - Server đổi `code` lấy thông tin kênh thanh toán/token bằng `client_secret` giữ kín phía server.
   - Hiển thị trang xác nhận tiếng Việt có sẵn nút **Sao chép mã kích hoạt về BrewPOS** (`BREWPOS-PAYOS-V1...` hoặc `BREWPOS-SEPAY-V1...`) để chủ quán dán 1 bước vào BrewPOS (không mở cổng cục bộ rủi ro trên máy POS).

---

## 2. Đăng ký App Partner với payOS / SePay

### Với payOS
- Gửi email tới **`support@payos.vn`** với nội dung đăng ký **Đối tác tích hợp phần mềm POS (Partner Connect / OAuth2)**:
  - Tên phần mềm: **BrewPOS**
  - Loại hình: Phần mềm quản lý bán hàng POS cho quán cà phê / F&B
  - Redirect / Callback URL: `https://<ten-mien-worker-cua-ban>/api/v1/bank-connect/callback`
  - Quyền cần cấp: tạo & tra cứu payment-request (`payment-requests:write payment-requests:read`)
  - Đề nghị cấp: `Partner Client ID`, `Partner Client Secret`, `Authorize URL`, `Token URL` (và `x-partner-code` nếu áp dụng chính sách đối tác).

### Với SePay
- Đăng ký chương trình **SePay OAuth2 App Partner** tại `my.sepay.vn` / liên hệ hỗ trợ SePay:
  - Redirect / Callback URL: `https://<ten-mien-worker-cua-ban>/api/v1/bank-connect/callback`
  - Scopes: `bank-account:read transaction:read`
  - Nhận `SEPAY_PARTNER_CLIENT_ID`, `SEPAY_PARTNER_CLIENT_SECRET`, `Authorize URL`, `Token URL`.

---

## 3. Cấu hình Cloudflare Secrets (0 dòng code cần sửa thêm)

Chạy trong thư mục `apps/cloud-api`:

```powershell
# Khóa ký HMAC-SHA256 cho state OAuth2 (tối thiểu 32 ký tự ngẫu nhiên)
npx wrangler secret put BANK_CONNECT_STATE_SECRET

# Khi payOS duyệt App Partner:
npx wrangler secret put PAYOS_PARTNER_CLIENT_ID
npx wrangler secret put PAYOS_PARTNER_CLIENT_SECRET
npx wrangler secret put PAYOS_OAUTH_AUTHORIZE_URL
npx wrangler secret put PAYOS_OAUTH_TOKEN_URL

# Khi SePay duyệt App Partner (tùy chọn):
npx wrangler secret put SEPAY_PARTNER_CLIENT_ID
npx wrangler secret put SEPAY_PARTNER_CLIENT_SECRET
npx wrangler secret put SEPAY_OAUTH_AUTHORIZE_URL
npx wrangler secret put SEPAY_OAUTH_TOKEN_URL

# Deploy Worker
npx wrangler deploy
```

> **Lưu ý an toàn:** Khi chưa cài đủ các secret trên, endpoint `POST /api/v1/admin/bank-connect/start` luôn trả lỗi trung thực `503 PARTNER_NOT_CONFIGURED` và BrewPOS tự hướng dẫn dùng tab **Kích hoạt nhanh (1 bước)** (Mức 2).
