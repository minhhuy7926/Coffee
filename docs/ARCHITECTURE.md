# BrewPOS V1 — Kiến trúc Kỹ thuật Tổng thể (`ARCHITECTURE.md`)

- **Phiên bản tài liệu:** `1.0 (BP-01 Draft — Awaiting Owner Acceptance)`
- **Ngày lập:** `2026-11-30 (+07:00)`
- **Tài liệu liên quan:** [`REQUIREMENTS.md`](REQUIREMENTS.md) · [`BUSINESS_RULES.md`](BUSINESS_RULES.md) · [`PAYMENT_FLOW.md`](PAYMENT_FLOW.md) · [`PRINTING_ARCHITECTURE.md`](PRINTING_ARCHITECTURE.md) · [`SECURITY_MODEL.md`](SECURITY_MODEL.md) · [`DECISIONS.md`](DECISIONS.md)

---

## 1. Sơ đồ Kiến trúc Tổng thể

```mermaid
flowchart LR
  subgraph POS["Windows 10/11 x64 POS (BrewPOS Terminal)"]
    UI["React + TS UI (WebView2)"] -->|"Tauri IPC Commands"| RUST["Rust Core Services"]
    RUST -->|"Atomic Tx (WAL + FULL)"| SQLITE[("SQLite Local DB")]
    SQLITE -->|"Print Queue"| PRINTW["Printer Service / Worker"]
    PRINTW -->|"Windows Spooler / ESC-POS"| PRINTER["Máy in nhiệt 58/80mm"]
    SQLITE -->|"Transactional Outbox"| SYNCW["Sync Worker"]
    RUST -->|"Online Backup API"| BACKUP["Ổ đĩa Backup thứ 2"]
  end

  subgraph CLOUD["Cloudflare Edge (Free-tier Minded)"]
    SYNCW -->|"HTTPS Batch Push / Pull"| WORKER["Cloudflare Workers API"]
    UI -->|"Tạo Payment Request / Check"| WORKER
    WORKER <-->|"Provider Adapter"| PROVIDER["Payment Provider (SePay / payOS / ...)"]
    PROVIDER -->|"Signed Webhook"| WORKER
    WORKER -->|"Idempotent Tx"| D1[("Cloudflare D1")]
    WORKER -.->|"Optional Backup"| R2[("Cloudflare R2")]
  end

  ADMIN["BrewPOS Manager (Admin Web Responsive)"] -->|"HTTPS + Auth"| WORKER
```

---

## 2. Kiến trúc Đa Môi trường (Dev → CI → Production)

| Môi trường | Nhãn chuẩn | Thành phần & Vai trò | Giới hạn kiểm chứng |
|---|---|---|---|
| **Development** | `MACOS_DEV` | `macOS Apple Silicon`, Google Antigravity, Node.js, React + TS, Rust + Cargo + SQLite, Tauri 2 dev | Chạy phát triển UI, unit tests domain/React, integration tests Rust + SQLite, preview trình duyệt. **Không** cài Windows SDK/MSVC trên Mac. |
| **Continuous Integration** | `WINDOWS_CI` | GitHub Actions `windows-latest` runner | Biên dịch kiểm tra target Windows (`tauri build`), chạy automated tests trên Windows. |
| **Production Target** | `WINDOWS_REAL` | `Windows 10/11 x64`, Tauri 2 Desktop App (`.exe`/`.msi`), WebView2, SQLite cục bộ, máy in nhiệt 58/80mm | Bắt buộc kiểm chứng thực tế trước phát hành: WebView2, DPI `100%/125%/150%`, ClearType, IME tiếng Việt, in giấy thật và nâng cấp installer. |

---

## 3. Ranh giới Lưu trữ SQLite Cục bộ (`Rust Persistence Boundary`)

- **Quyền truy cập:** Duy nhất tầng **Rust Core Services** được mở và ghi SQLite. Frontend WebView2 **không** có plugin SQL trực tiếp và **không** được chạy câu lệnh SQL tùy ý (chỉ gọi Tauri Commands có kiểu dữ liệu rõ ràng).
- **Cấu hình an toàn bắt buộc khi mở kết nối:**
  - `PRAGMA journal_mode = WAL;`
  - `PRAGMA synchronous = FULL;`
  - `PRAGMA foreign_keys = ON;`
  - `PRAGMA busy_timeout = 5000;`
- **Nhóm bảng dữ liệu cốt lõi (mức thiết kế khái niệm cho `BP-08`..`BP-14`):**
  1. **Catalog:** `categories`, `products`, `product_variants` / `modifiers`, `menu_sync_state`.
  2. **Orders & Shifts:** `orders`, `order_items` (chứa snapshot tên/giá/topping), `shifts`, `cash_movements`.
  3. **Payments & Ledger:** `payment_requests`, `payment_attempts`, `confirmed_payments` (`UNIQUE(order_id)` cho trạng thái `CONFIRMED`), `financial_ledger_entries` (chỉ append, không sửa/xóa).
  4. **Outbox, Print & Audit:** `sync_outbox`, `sync_checkpoints`, `print_jobs` (`UNIQUE(idempotency_key)`), `audit_logs`, `users`, `app_settings`.

---

## 4. Kiến trúc Đồng bộ Offline-First (`Transactional Outbox → Workers → D1`)

### 4.1. Năm trạng thái Đồng bộ của Sự kiện / Đơn hàng
| Trạng thái | Ý nghĩa | Hiển thị trên UI |
|---|---|---|
| `LOCAL_COMMITTED` | Đã ghi an toàn vào SQLite trên POS, vừa đưa vào hàng đợi outbox | Badge hệ thống phản ánh có mục chờ đồng bộ |
| `PENDING_SYNC` | Đang chờ gửi hoặc đang thực hiện gửi batch lên Cloudflare Workers | Hiển thị `N mục chờ đồng bộ` hoặc `Đang đồng bộ…` |
| `CLOUD_ACKNOWLEDGED` | Cloudflare Worker đã ghi D1 thành công và trả `ACK` khớp `event_id` + `payload_hash` | Cập nhật mốc `Đã đồng bộ lúc HH:MM` |
| `FAILED_SYNC` | Đẩy thất bại do mất mạng/timeout/5xx; sẽ tự retry theo backoff | Cảnh báo `--color-danger` + lý do + nút `"Thử lại đồng bộ"` |
| `NEEDS_RECONCILIATION` | Phát hiện lệch trạng thái hoặc `payload_hash` conflict giữa POS và D1 | Gắn cờ nổi bật ở cả POS & Admin, không tự ghi đè âm thầm |

### 4.2. Đặc tả Giao thức Đồng bộ & Chống trùng
Mỗi bản ghi trong `sync_outbox` mang phong bì (envelope) chuẩn:
- **`event_id`:** UUID/ULID duy nhất sinh tại nguồn phát sinh sự kiện.
- **`device_id`:** Định danh thiết bị POS duy nhất đã được cấp phép.
- **`sequence_number`:** Số thứ tự tăng đơn điệu cục bộ theo thiết bị để phát hiện thiếu gói hoặc thứ tự lệch.
- **`event_type`:** Ví dụ `ORDER_PAID_CASH`, `ORDER_PAID_QR_APPLIED`, `ORDER_REFUNDED`, `SHIFT_OPENED`, `SHIFT_CLOSED`, `CASH_MOVEMENT`.
- **`payload_version`:** Phiên bản schema payload (vd: `1`) để tương thích ngược khi nâng cấp app.
- **`payload_hash`:** SHA-256 của canonical JSON payload.
- **`idempotency_key`:** Khóa chống trùng nghiệp vụ (ví dụ `pay:order:<order_id>:confirm` hoặc `ledger:<event_id>`).

**Cơ chế xử lý trên Cloudflare Worker & D1:**
1. **Không dùng timestamp đơn thuần để chống trùng** (vì đồng hồ máy có thể lệch hoặc hai thao tác xảy ra cùng mili-giây).
2. Worker kiểm tra bảng `processed_events(event_id PRIMARY KEY, idempotency_key UNIQUE, payload_hash, ...)`:
   - Nếu `event_id` đã tồn tại và **`payload_hash` khớp** → trả về `ACK (ALREADY_PROCESSED)` mà **không** ghi thêm vào ledger D1.
   - Nếu `event_id` đã tồn tại nhưng **`payload_hash` khác** → từ chối ghi đè và đánh dấu `NEEDS_RECONCILIATION` + audit cảnh báo.
3. **Retry & Backoff:** POS dùng exponential backoff có jitter (vd: `5s → 15s → 45s → 2m → 5m` `[PROPOSED]`) và giữ nguyên bản ghi trong `sync_outbox` cho đến khi nhận `ACK` xác thực.
4. **Sync Checkpoint (Pull):** POS lưu `last_pulled_cursor` để kéo thay đổi menu (`menu_revision`) và kết quả xác nhận QR từ D1 theo lô nhỏ, không kéo lại toàn bộ lịch sử.

---

## 5. Kiến trúc Cloudflare Free-tier & Kịch bản Suy giảm

### 5.1. Nguyên tắc tối ưu hạn mức Cloudflare Free
- **Batch sync:** Gom nhiều sự kiện outbox (vd: tối đa `20–50` sự kiện/request `[PROPOSED]`) thay vì mỗi giao dịch mở nhiều request lẻ.
- **Không polling dày đặc:** Khi không có đơn QR `PENDING`, không poll liên tục; khi đang chờ thanh toán QR, dùng chu kỳ kiểm tra tiết chế (vd: `3s–5s` trong cửa sổ chờ hoặc webhook-push + manual re-check `[PROPOSED]`).
- **Pagination & Indexes:** Mọi API lịch sử đơn và báo cáo trên D1 bắt buộc dùng `LIMIT/OFFSET` hoặc cursor pagination kèm index theo `(business_date, status, created_at)`.
- **Tách ảnh khỏi dữ liệu tài chính:** Nếu có ảnh món, không nhúng base64 vào bảng giao dịch D1; ưu tiên asset tĩnh/R2 hoặc đường dẫn cục bộ trên POS.
- **Khả năng nâng cấp Paid:** Kiến trúc stateless Worker + D1 chuẩn giúp nâng cấp lên Workers Paid mà không phải viết lại logic khi lưu lượng quán vượt Free-tier.

### 5.2. Xử lý 6 tình huống suy giảm Cloud
| Tình huống | Hành vi bắt buộc |
|---|---|
| **Workers chạm giới hạn request/CPU** | POS tạm dừng đẩy batch, giữ toàn bộ trong `sync_outbox`, hiển thị trạng thái chờ đồng bộ; Admin hiển thị thông báo quá tải tạm thời. |
| **D1 từ chối truy vấn / lỗi lock** | Worker trả `503` (không trả `200` giả); provider sẽ retry webhook; POS giữ outbox và retry theo backoff. |
| **API timeout** | POS giữ nguyên `PENDING_SYNC`; khi retry với cùng `event_id` + `idempotency_key`, nếu lần trước đã kịp ghi D1, Worker trả lại `ACK` mà không ghi trùng. |
| **Mất Internet hoàn toàn** | Bán tiền mặt & in bill bình thường; QR hiển thị cảnh báo offline không tự xác minh; outbox tích lũy an toàn trên SQLite. |
| **Hết dung lượng D1 / R2** | Dừng ghi mới kèm cảnh báo đỏ tại Admin System Health; POS vẫn bán tiền mặt offline trên SQLite cục bộ. |
| **Admin chưa nhận được dữ liệu mới** | Admin luôn hiển thị `last_sync_at` và số sự kiện chưa đồng bộ (hoặc cảnh báo `"Dữ liệu có thể chưa cập nhật từ POS"` nếu quá ngưỡng thời gian). |

---

## 6. Kiến trúc Payment Provider Adapter & Printer Service

- **Payment Provider Adapter (Cloud Worker Boundary):** Đóng gói sau interface thống nhất (`createPaymentRequest`, `verifyWebhook`, `parseWebhookPayload`, `queryPaymentStatus`, `mapProviderError`). Mọi logic đơn hàng, chống trùng và sổ cái không phụ thuộc trực tiếp vào định dạng riêng của SePay hay payOS (chi tiết tại [`PAYMENT_FLOW.md`](PAYMENT_FLOW.md)).
- **Printer Service (POS Rust Boundary):** Tách rời hoàn toàn khỏi `Payment Service`. Giao tiếp duy nhất qua bảng `print_jobs` trong SQLite để đảm bảo lỗi in, mất kết nối USB/LAN hoặc tắt máy giữa chừng không ảnh hưởng tính toàn vẹn tài chính (chi tiết tại [`PRINTING_ARCHITECTURE.md`](PRINTING_ARCHITECTURE.md)).

---

## 7. Kiến trúc Backup & Khôi phục (`Backup & Recovery`)

### 7.1. Local Backup (POS Windows)
- **Cơ chế:** Dùng **SQLite Online Backup API** (tạo snapshot nhất quán ngay cả khi đang mở kết nối WAL), chạy **`PRAGMA integrity_check`** và tính **`SHA-256` checksum** cho mỗi tệp backup.
- **Vị trí lưu:** Bắt buộc cho phép/yêu cầu Admin cấu hình lưu sang **ổ đĩa vật lý thứ hai / USB gắn cố định** (`[PROPOSED]` không coi bản sao trên cùng ổ C:\ là phục hồi thảm họa).
- **Lịch đề xuất `[PROPOSED]`:** Tự động sao lưu cục bộ mỗi **15 phút** (nếu có thay đổi dữ liệu) với chính sách xoay vòng giữ bản gần nhất (retention `[PROPOSED: giữ 7 ngày gần nhất / 96 bản gần nhất]`). Cảnh báo đỏ ngay trên POS & Admin nếu thiếu ổ đĩa đích, thiếu dung lượng hoặc checksum/integrity fail.

### 7.2. Cloud Backup & Chống Ghi đè Dữ liệu Mới
- **D1 Time Travel:** Tận dụng cơ chế sao lưu tích hợp theo giới hạn gói Cloudflare Free, không phụ thuộc mù quáng như bản lưu trữ dài hạn vô hạn.
- **Cloudflare R2 (Tùy chọn):** Nếu chủ quán kích hoạt R2, POS hoặc Worker có thể đẩy bản dump/snapshot đã mã hóa hằng ngày (`[PROPOSED]`). Nếu không cấu hình R2, POS vẫn hoạt động đầy đủ bình thường.
- **Quy tắc chống ghi đè khi Restore (CRITICAL):**
  - Không bao giờ khôi phục trực tiếp đè lên DB sống mà chưa tạo bản sao an toàn của DB hiện tại và chưa diễn tập mở trên DB tách biệt.
  - Trước khi kích hoạt bản khôi phục, phải đối soát **`sync_outbox` chưa đồng bộ** và mốc sự kiện trên D1: **cấm** khôi phục bản Cloud/backup cũ ghi đè làm mất các giao dịch tiền mặt mới hơn đã `COMMIT` trên POS nhưng chưa kịp đồng bộ.
