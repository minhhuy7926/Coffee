# BrewPOS V1 — Luồng Thanh toán, Máy trạng thái & Provider Adapter (`PAYMENT_FLOW.md`)

- **Phiên bản tài liệu:** `1.0 (BP-01 Draft — Awaiting Owner Acceptance)`
- **Ngày lập:** `2026-11-30 (+07:00)`
- **Tài liệu liên quan:** [`REQUIREMENTS.md`](REQUIREMENTS.md) · [`BUSINESS_RULES.md`](BUSINESS_RULES.md) · [`PRINTING_ARCHITECTURE.md`](PRINTING_ARCHITECTURE.md) · [`ARCHITECTURE.md`](ARCHITECTURE.md) · [`SECURITY_MODEL.md`](SECURITY_MODEL.md) · [`DECISIONS.md`](DECISIONS.md)

---

## 1. Luồng Thanh toán Tiền mặt (`CASH` — 17 Bước Bắt buộc)

Thanh toán tiền mặt chạy **100% offline** trên BrewPOS Terminal; toàn bộ ghi nhận tài chính và tác vụ tự động in nằm trong một SQLite transaction nguyên tử trước khi giao cho Print Worker.

```mermaid
sequenceDiagram
  autonumber
  actor Staff as Nhan vien (POS)
  participant UI as React Checkout UI
  participant Rust as Rust Payment Service
  participant DB as SQLite (WAL + FULL)
  participant PrintW as Printer Service Worker
  participant SyncW as Sync Worker

  Staff->>UI: Hoan tat don, chon "Tien mat"
  UI-->>Staff: Hien thi tong tien (INTEGER VND)
  Staff->>UI: Nhap tien khach dua & bam "Xac nhan da nhan tien"
  UI->>UI: Khoa nut (loading) chong double-click
  UI->>Rust: confirm_cash_payment(order_id, tendered_vnd, idempotency_key)
  Rust->>Rust: Validate quyen, trang thai don, tendered >= total, tinh change_vnd (i64)
  Rust->>DB: BEGIN IMMEDIATE TRANSACTION
  Rust->>DB: 1. Ghi Order / Order Snapshot (status = PAID)
  Rust->>DB: 2. Ghi ConfirmedPayment (UNIQUE order_id)
  Rust->>DB: 3. Ghi FinancialLedgerEntry (CASH_SALE, event_id)
  Rust->>DB: 4. Ghi SyncOutboxEvent (PENDING_SYNC)
  Rust->>DB: 5. Ghi PrintJob (AUTO_RECEIPT, PRINT_PENDING) neu auto_print = ON
  alt COMMIT thanh cong
    DB-->>Rust: COMMIT OK
    Rust-->>UI: Tra ve ket qua PAID + change_vnd + receipt_id
    UI-->>Staff: Hien thi thanh toan thanh cong + tien thua
    Rust->>PrintW: Thong bao co PrintJob moi (ngoai SQLite tx)
    PrintW-->>DB: Cap nhat PRINT_PENDING -> PRINTING -> PRINTED / PRINT_FAILED
    SyncW-->>DB: Dong bo bat dong bo len Cloudflare khi co mang
  else COMMIT that bai
    DB-->>Rust: ROLLBACK
    Rust-->>UI: Tra loi loi luu SQLite (khong xac nhan PAID, khong in)
    UI-->>Staff: Giu nguyen don OPEN + hien banner loi ro rang
  end
```

### Quy trình 17 bước chuẩn
1. Nhân viên hoàn thành đơn hàng trên POS.
2. Chọn phương thức **`Tiền mặt` (`CASH`)**.
3. Giao diện hiển thị rõ tổng tiền cần thu (`total_vnd`, `INTEGER VND`).
4. Nhân viên nhập số tiền khách đưa (`tendered_vnd`) qua keypad hoặc phím mệnh giá gợi ý.
5. Tính và hiển thị tiền thừa chính xác bằng số nguyên VND (`change_vnd = tendered_vnd - total_vnd`).
6. Nhân viên bấm **`"Xác nhận đã nhận tiền"`** (UI khóa nút ngay để chống double-click).
7. Rust Service xác thực quyền người dùng, phiên ca mở, trạng thái đơn, `tendered_vnd >= total_vnd` và kiểm tra `idempotency_key`.
8. Mở SQLite transaction (`BEGIN IMMEDIATE`).
9. Ghi `Order` + `OrderSnapshot` (`status = 'PAID'`).
10. Ghi `ConfirmedPayment` (`method = 'CASH'`, `UNIQUE(order_id)`).
11. Ghi `FinancialLedgerEntry` (`CASH_SALE`, `event_id` duy nhất).
12. Ghi `SyncOutboxEvent` (`PENDING_SYNC`).
13. Ghi `PrintJob` (`job_type = 'AUTO_RECEIPT'`, `status = 'PRINT_PENDING'`, khóa duy nhất `auto_print:<payment_id>`).
14. Thực thi `COMMIT`.
15. Chỉ sau khi `COMMIT` thành công mới hiển thị màn hình/trạng thái **"Thanh toán thành công"** cùng tiền thối lại.
16. Print Worker (chạy độc lập ngoài transaction) gửi lệnh in bill tới máy in nhiệt Windows.
17. Cập nhật kết quả in (`PRINTED` hoặc `PRINT_FAILED` / `PRINT_UNKNOWN`) và hiển thị trong lịch sử đơn/hàng đợi in.

---

## 2. Luồng Thanh toán QR Chuyển khoản (`BANK_TRANSFER_QR` — 14 Bước)

```mermaid
sequenceDiagram
  autonumber
  actor Staff as Nhan vien (POS)
  actor Guest as Khach hang
  participant UI as React QR UI
  participant Rust as Rust Payment Service
  participant Worker as Cloudflare Worker API
  participant Adapter as Payment Provider Adapter
  participant Provider as Payment Provider (SePay/payOS/...)
  participant D1 as Cloudflare D1
  participant DB as SQLite (POS)
  participant PrintW as Printer Service Worker

  Staff->>UI: Chon "Chuyen khoan QR"
  UI->>Rust: create_qr_payment_request(order_id)
  Rust->>DB: Kiem tra don OPEN & tao PaymentRequest (CREATED, payment_ref duy nhat)
  Rust->>Worker: POST /payments/qr-requests (order_id, amount_vnd, payment_ref)
  Worker->>Adapter: createPaymentRequest(...)
  Adapter->>Provider: Dang ky giao dich / tao thong tin QR
  Provider-->>Adapter: QR payload + bank info + provider_tx_ref
  Adapter-->>Worker: NormalizedQrResponse
  Worker->>D1: Luu payment_request (PENDING)
  Worker-->>Rust: Tra QR data + bank_name + account_name + payment_ref
  Rust->>DB: Cap nhat PaymentRequest = PENDING, Order = PAYMENT_PENDING
  Rust-->>UI: Hien thi QR lon + so tien + ngan hang + noi dung CK
  Guest->>Provider: Quet QR va xac nhan chuyen khoan
  Provider->>Worker: POST /webhooks/payment (signed payload)
  Worker->>Adapter: verifyWebhook(headers, rawBody)
  alt Chu ky khong hop le
    Worker-->>Provider: 401/403 (Tu choi, ghi audit log)
  else Chu ky hop le
    Worker->>Adapter: parseWebhookPayload(...)
    Worker->>D1: Kiem tra payment_ref, amount_vnd, VND, receiving_account & idempotency
    alt Khop dung so tien & chua CONFIRMED
      Worker->>D1: Tx idempotent -> ConfirmedPayment + Ledger(QR_SALE) + SyncEvent
      Worker-->>Provider: 200 OK
    else Sai so tien / Tre han / Da PAID bang CASH
      Worker->>D1: Ghi nhan NEEDS_REVIEW (khong mat tien, khong cong trung doanh thu)
      Worker-->>Provider: 200 OK
    end
  end
  Rust->>Worker: Dong bo / Nhan trang thai xac nhan tu D1
  Rust->>DB: Tx: Cap nhat Order=PAID + ConfirmedPayment + Ledger + OutboxAck + PrintJob(AUTO_RECEIPT)
  DB-->>Rust: COMMIT OK
  Rust-->>UI: Hien thi "Thanh toan thanh cong"
  Rust->>PrintW: Kich hoat in tu dong (ngoai SQLite tx)
```

### Nguyên tắc bất khả xâm phạm của luồng QR
- **Không** tự xác nhận `PAID` khi QR mới tạo, khi khách mới quét QR, khi khách đưa ảnh chụp màn hình, hay theo tín hiệu tự tạo từ frontend.
- **Không** tin webhook chưa xác thực chữ ký/secret chính thức của provider.
- Webhook đến trùng chỉ trả `200 OK`, **0** bút toán trùng và **0** lệnh in tự động mới.
- Nếu số tiền thực nhận `!= total_vnd`, hoặc đơn đã thu `CASH` trước đó, hoặc `PaymentRequest` đã hết hạn/hủy: ghi vào **`NEEDS_REVIEW`** để bảo toàn dấu vết dòng tiền cho Admin đối soát.

---

## 3. Máy Trạng thái Thanh toán (`Payment State Machine`)

```mermaid
stateDiagram-v2
  [*] --> CREATED: Khoi tao PaymentRequest
  CREATED --> PENDING: Tao QR thanh cong / Cho thu tien
  CREATED --> FAILED: Loi validate hoac loi goi Provider
  PENDING --> CONFIRMED: CASH COMMIT OK / QR Webhook hop le / ADMIN_MANUAL
  PENDING --> EXPIRED: Qua thoi han cho QR (expires_at)
  PENDING --> FAILED: Huy yeu cau truoc khi thanh toan
  PENDING --> NEEDS_REVIEW: Chuyen sai so tien / Loi doi soat
  EXPIRED --> NEEDS_REVIEW: Webhook den muon sau khi het han
  FAILED --> NEEDS_REVIEW: Tien van ve sau khi huy request
  CONFIRMED --> REFUNDED: ADMIN hoan tien (Compensating Ledger Event)
```

### 3.1. Bảng điều kiện chuyển trạng thái & Phân quyền
| Từ trạng thái | Sang trạng thái | Tác nhân / Điều kiện kích hoạt | Tác động sổ cái (`FinancialLedgerEntry`) |
|---|---|---|---|
| `[*]` | `CREATED` | `STAFF`/`ADMIN` bắt đầu luồng thu tiền | Không |
| `CREATED` | `PENDING` | POS ghi nhận chờ thu (`QR` đã nhận dữ liệu từ Worker/Provider) | Không |
| `CREATED` | `FAILED` | Lỗi gọi Provider/Worker hoặc dữ liệu không hợp lệ trước khi có QR | Không |
| `PENDING` | `CONFIRMED` | `CASH` COMMIT SQLite; hoặc Webhook hợp lệ khớp tiền + COMMIT; hoặc `ADMIN_MANUAL` + PIN + lý do + COMMIT | Tạo 1 `CASH_SALE` hoặc `QR_SALE` (`+total_vnd`) |
| `PENDING` | `EXPIRED` | Hết thời gian chờ QR (`[PROPOSED: 15 phút]`) và chưa có xác nhận | Không |
| `PENDING` | `FAILED` | Nhân viên hủy yêu cầu QR để đổi sang phương thức khác khi chưa nhận tiền | Không |
| `PENDING` / `EXPIRED` / `FAILED` | `NEEDS_REVIEW` | Webhook báo tiền về nhưng sai số tiền, quá hạn, hoặc đơn đã thu `CASH` trước đó | Không tự cộng `SALE`; tạo bản ghi đối soát riêng |
| `CONFIRMED` | `REFUNDED` | Chỉ `ADMIN` thực hiện hoàn tiền kèm lý do & audit log | Tạo 1 `CASH_REFUND` / `QR_REFUND` (`-refund_vnd`) |

### 3.2. Các chuyển đổi bị cấm tuyệt đối
- `CONFIRMED → PENDING | EXPIRED | FAILED`
- `REFUNDED → CONFIRMED | REFUNDED` (cấm hoàn tiền hai lần)
- `EXPIRED | FAILED → CONFIRMED` trực tiếp bởi frontend/nhân viên thường (phải đi qua `NEEDS_REVIEW` và xử lý đối soát có quyền `ADMIN`, hoặc tạo `PaymentRequest` mới).

---

## 4. Payment Provider Adapter (Thiết kế Giao diện Không Phụ thuộc Nhà cung cấp)

Tại `BP-01`, **chưa chốt provider chính thức** và **chưa kết nối ngân hàng thật**. Toàn bộ tích hợp đặt sau lớp `PaymentProviderAdapter` ở Cloudflare Worker:

```ts
// Thiết kế khái niệm (Contract only — chưa viết code triển khai tại BP-01)
export interface PaymentProviderAdapter {
  readonly providerCode: 'SEPAY' | 'PAYOS' | 'CUSTOM_VN';
  createPaymentRequest(input: CreateQrInput): Promise<CreateQrOutput>;
  verifyWebhook(headers: Record<string, string>, rawBody: string): Promise<WebhookAuthResult>;
  parseWebhookPayload(rawBody: string): Promise<NormalizedTransferEvent>;
  queryPaymentStatus(paymentRef: string, providerTxRef?: string): Promise<ProviderStatusResult>;
}
```

### Tiêu chí đánh giá trước khi chọn Provider chính thức (ở giai đoạn tích hợp)
| Tiêu chí bắt buộc | SePay / payOS / Nhà cung cấp khác cần xác minh |
|---|---|
| **Ngân hàng hỗ trợ** | Có hỗ trợ tài khoản ngân hàng thực tế của chủ quán không? |
| **API & Webhook** | Có webhook push tức thời + API `queryPaymentStatus` dự phòng khi rớt webhook không? |
| **Cơ chế xác thực** | Có chữ ký HMAC/Signature/API Token chuẩn xác minh được trên Cloudflare Workers không? |
| **Chi phí & Điều kiện** | Phí giao dịch/gói tháng, hạn mức miễn phí (không tự giả định miễn phí hoàn toàn), điều kiện KYC cá nhân/hộ kinh doanh? |
| **Tính tương thích Workers** | Có chạy thuần `fetch` + Web Crypto API trên Cloudflare Workers (không cần SDK Node native) không? |
| **Khả năng hoàn tiền** | Hỗ trợ hoàn tiền qua API hay hoàn thủ công từ app ngân hàng chủ quán? |

---

## 5. Xử lý Mất mạng, Sai tiền, Đến muộn & Xác nhận Thủ công (`ADMIN_MANUAL`)

| Kịch bản ngoại lệ | Xử lý tại POS / Cloud |
|---|---|
| **POS mất mạng trước khi tạo QR** | Cảnh báo đỏ/vàng rõ: `"Không có kết nối mạng để tạo và xác minh thanh toán QR. Vui lòng chuyển sang Tiền mặt hoặc kiểm tra mạng."` |
| **POS mất mạng sau khi đã hiện QR** | Hiển thị trạng thái **`Chưa xác minh (Offline)`**; cấm tự đánh dấu `PAID` và cấm tự in bill `"Đã thanh toán"`. Khi có mạng lại, POS đồng bộ kết quả đã được D1 ghi nhận → `COMMIT` SQLite → tự động in bill. |
| **Webhook bị lỗi / trễ khi khách đã chuyển khoản** | Cho phép **`ADMIN`** (xác thực PIN/Mật khẩu Admin) thực hiện **`ADMIN_MANUAL` confirm**: bắt buộc nhập lý do, ghi `actor_id`, `timestamp`, `audit_logs`, gắn nhãn rõ **`Xác nhận thủ công bởi Admin`** (tách biệt với **`Đã xác minh tự động từ Provider`**) và hiện cảnh báo không che giấu rủi ro nếu tiền chưa thực sự vào tài khoản. |
| **Chuyển khoản sai số tiền** | Chuyển sang `NEEDS_REVIEW` (`AMOUNT_MISMATCH`), hiển thị số tiền kỳ vọng vs thực nhận (`INTEGER VND`), giữ nguyên tiền thực nhận trong nhật ký đối soát, không tự `PAID`. |
| **Chuyển khoản đến muộn sau khi đã thu Tiền mặt** | Đơn giữ nguyên `ConfirmedPayment(CASH)`; khoản chuyển khoản ghi vào `NEEDS_REVIEW` (`LATE_DUPLICATE_TRANSFER`) kèm cảnh báo trên Admin & POS để `ADMIN` hoàn trả cho khách, tuyệt đối không nhân đôi doanh thu và không bỏ sót tiền vào ngân hàng. |

---

## 6. Hợp đồng UI Màn hình Thanh toán (Theo BrewPOS Tokens & Skills)

- Áp dụng từ khóa thiết kế trong [`DESIGN_SYSTEM.md`](../DESIGN_SYSTEM.md) và [`UI_GUIDELINES.md`](../UI_GUIDELINES.md); tham chiếu cấu trúc component và trạng thái từ `Frontend Design` & `Web Design Guidelines v1.1.0`:
  - **Không** sửa màu (`#F6F7F9`, `#FFFFFF`, `#111827`, `#1D4ED8`, semantic tokens) hay font (`Be Vietnam Pro`, `JetBrains Mono`).
  - Nút chuyển phương thức `Tiền mặt` / `Quét QR chuyển khoản`, các phím keypad số và các nút mệnh giá gợi ý tối thiểu `44×44px`, `touch-action: manipulation`, hỗ trợ `Tab`/`Enter`/`Esc` và `:focus-visible`.
  - Mọi số tiền dùng `tabular-nums` + `vi-VN` (`\u00A0₫`); mã tham chiếu chuyển khoản dùng `JetBrains Mono`; trạng thái chờ/thành công/cần kiểm tra/lỗi kết nối công bố qua `aria-live="polite"` với **Lucide icon + chữ + màu**.
