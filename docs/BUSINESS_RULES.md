# BrewPOS V1 — Quy tắc Nghiệp vụ & Toàn vẹn Tài chính (`BUSINESS_RULES.md`)

- **Phiên bản tài liệu:** `1.0 (BP-01 Draft — Awaiting Owner Acceptance)`
- **Ngày lập:** `2026-11-30 (+07:00)`
- **Tài liệu liên quan:** [`REQUIREMENTS.md`](REQUIREMENTS.md) · [`DOMAIN_RULES.md`](DOMAIN_RULES.md) · [`PAYMENT_FLOW.md`](PAYMENT_FLOW.md) · [`PRINTING_ARCHITECTURE.md`](PRINTING_ARCHITECTURE.md) · [`ARCHITECTURE.md`](ARCHITECTURE.md) · [`SECURITY_MODEL.md`](SECURITY_MODEL.md) · [`DECISIONS.md`](DECISIONS.md)

---

## 1. Bất biến Tài chính Bắt buộc (`Financial Invariants`)

1. **Tiền tệ là số nguyên VND (`INTEGER VND`):** Mọi giá món, topping, giảm giá, tạm tính, tổng tiền, tiền khách đưa, tiền thừa, tiền đầu ca, thu/chi ca và hoàn tiền lưu bằng số nguyên `i64` (Rust) / `INTEGER` (SQLite/D1). **Cấm tuyệt đối** dùng `float` / `f32` / `f64` / `REAL` cho tính toán tiền.
2. **Snapshot giá tại thời điểm bán:** Khi lưu hoặc thanh toán đơn, toàn bộ tên món, đơn giá gốc, size, topping, giá topping và công thức giảm giá được **sao chép cứng (snapshot)** vào `order_items` / `orders`. Việc Admin sửa giá hoặc ẩn món sau đó không bao giờ làm thay đổi giá trị đơn cũ.
3. **Múi giờ kế toán cố định:** Mọi ranh giới ngày, ca, báo cáo hôm nay/tuần/tháng tính theo `Asia/Ho_Chi_Minh` (`UTC+07:00`). Timestamp lưu chuẩn ISO-8601 UTC hoặc epoch ms kèm trường ngày nghiệp vụ theo `+07:00`.
4. **Ghi nhận thanh toán nguyên tử (Atomic SQLite Transaction):** Mọi xác nhận thanh toán phải ghi đủ **`Order/OrderSnapshot` + `ConfirmedPayment` + `FinancialLedgerEntry` + `SyncOutboxEvent` + `PrintJob`** (nếu bật auto-print) trong **cùng một transaction SQLite** với `WAL` và `synchronous = FULL`. Nếu `COMMIT` thất bại, không được báo thành công và không kích hoạt in.
5. **Mỗi sự kiện tài chính có định danh duy nhất & Idempotency Key:** Mọi bút toán trong `FinancialLedgerEntry` và `SyncOutboxEvent` có `event_id` (UUID/ULID) và `idempotency_key` duy nhất; kèm `payload_hash` (SHA-256 canonical payload) để phát hiện xung đột dữ liệu.
6. **Sổ cái bất biến (`Immutable Ledger`):** Cấm `DELETE` hoặc `UPDATE` số tiền/loại sự kiện trên bất kỳ dòng `FinancialLedgerEntry` đã ghi nhận.
7. **Hoàn tiền / Điều chỉnh dùng sự kiện bù trừ (`Compensating Event`):** Hủy hoặc hoàn đơn `PAID` phải phát sinh một dòng `FinancialLedgerEntry` mới mang dấu âm/loại `REFUND` có liên kết `reference_event_id`, `actor_id`, `reason` và `audit_log`. Không âm thầm sửa doanh thu lịch sử.
8. **Nguồn tính doanh thu duy nhất:** Doanh thu chỉ được tính từ `FinancialLedgerEntry` (`SALE` trừ `REFUND`). **Tuyệt đối không** cộng doanh thu từ `PrintJob`, từ đơn `DRAFT`/`OPEN`, từ `PaymentRequest` đang `PENDING` hoặc từ ảnh chụp màn hình do khách/frontend gửi.
9. **Chống nhân đôi doanh thu:** Một đơn hàng có tối đa **1 `ConfirmedPayment` ở trạng thái `CONFIRMED`**. Double-click, retry mạng hay webhook gửi lặp nhiều lần chỉ tạo đúng **1 hiệu ứng tài chính** và tối đa **1 `PrintJob` tự động (`AUTO_RECEIPT`)**.
10. **Bảo toàn hàng đợi đồng bộ:** Tuyệt đối **không xóa** hay đánh dấu hoàn tất bản ghi trong `sync_outbox` trước khi nhận được `ACK` hợp lệ từ Cloudflare Worker xác nhận đã ghi an toàn vào D1.

---

## 2. Vòng đời Đơn hàng (`Order Lifecycle`)

### 2.1. Tập trạng thái đơn hàng
| Trạng thái | Ý nghĩa | Cho phép sửa món? | Ảnh hưởng doanh thu? |
|---|---|---|---|
| `DRAFT` | Đơn tạm đang chọn món trên POS (có thể chưa lưu bền hoặc lưu nháp) | Có | Không |
| `OPEN` | Đơn đã lưu xuống SQLite (`Giữ đơn` / `Bàn đang phục vụ`) | Có (nếu không bị khóa bởi QR `PENDING`) | Không |
| `PAYMENT_PENDING` | Đơn đang khóa chờ xác nhận thanh toán QR (`PaymentRequest` đang `PENDING`) | Không (phải hủy request QR trước nếu muốn sửa đơn) `[PROPOSED]` | Không |
| `PAID` | Đã có `ConfirmedPayment` và `FinancialLedgerEntry(SALE)` được `COMMIT` | **Cấm** | Có (`+total_vnd`) |
| `CANCELLED` | Đơn chưa thanh toán bị hủy bởi nhân viên/Admin | **Cấm** | Không |
| `REFUNDED` | Đơn từng `PAID` đã được Admin hoàn tiền toàn phần qua sự kiện `REFUND` | **Cấm** | Có (bù trừ `-refund_vnd`) |

### 2.2. Chuyển đổi hợp lệ & bị cấm
- **Hợp lệ:**
  - `DRAFT → OPEN` (lưu tạm)
  - `DRAFT | OPEN → PAYMENT_PENDING` (khi khởi tạo `PaymentRequest` QR)
  - `PAYMENT_PENDING → OPEN` (khi hủy/hết hạn/thất bại `PaymentRequest` QR mà chưa có giao dịch vào tiền)
  - `DRAFT | OPEN → PAID` (thanh toán `CASH` COMMIT thành công)
  - `PAYMENT_PENDING → PAID` (nhận `CONFIRMED` từ QR webhook hoặc xác nhận Admin hợp lệ và COMMIT thành công)
  - `DRAFT | OPEN → CANCELLED` (hủy đơn chưa thu tiền)
  - `PAID → REFUNDED` (chỉ `ADMIN`, phát sinh sự kiện `REFUND` bù trừ)
- **Cấm tuyệt đối:**
  - `PAID → DRAFT | OPEN | CANCELLED`
  - `CANCELLED → OPEN | PAID | REFUNDED`
  - `REFUNDED → PAID | OPEN | REFUNDED` (chống hoàn tiền hai lần)

### 2.3. Quy tắc Giảm giá & Làm tròn `[PROPOSED]`
- `subtotal_vnd = sum((base_price_vnd + sum(modifier_delta_vnd)) * quantity)`
- Nếu giảm giá cố định `FIXED_VND`: `discount_vnd = input_vnd` (yêu cầu `0 <= discount_vnd <= subtotal_vnd`).
- Nếu giảm giá phần trăm `PERCENT` (`0 <= p <= 100`):
  - `[PROPOSED]` Làm tròn xuống về số nguyên VND (`floor(subtotal_vnd * p / 100)`) hoặc làm tròn hàng nghìn — **chờ chủ quán chốt tại `BP-01`**, nhưng công thức phải chạy duy nhất ở domain/Rust và đảm bảo `0 <= discount_vnd <= subtotal_vnd`.
- `total_vnd = subtotal_vnd - discount_vnd >= 0`.

---

## 3. Vòng đời Thanh toán & Phân tách Thực thể (`Payment Lifecycle`)

### 3.1. Phân tách 4 thực thể bắt buộc
1. **`PaymentRequest`:** Ý định thu tiền cho một đơn (tổng tiền kỳ vọng, phương thức, mã tham chiếu ngân hàng `payment_ref`, hạn hết hiệu lực `expires_at`). Một đơn có thể có nhiều request tuần tự nếu request trước `EXPIRED`/`FAILED`/`CANCELLED`, nhưng tại một thời điểm chỉ tối đa **1 request QR `PENDING` hiệu lực**.
2. **`PaymentAttempt`:** Từng lần thử thao tác hoặc sự kiện phản hồi (nhân viên bấm thu tiền mặt, webhook gửi về từ provider, hoặc lần query trạng thái provider). Dùng để ghi vết chẩn đoán và chống race condition.
3. **`ConfirmedPayment`:** Bằng chứng thanh toán đã được xác thực và `COMMIT` cho đơn hàng (`CASH` hoặc `BANK_TRANSFER_QR`). Có ràng buộc duy nhất `UNIQUE(order_id)` cho trạng thái `CONFIRMED` (cấm 1 đơn có 2 `ConfirmedPayment`).
4. **`FinancialLedgerEntry`:** Bút toán sổ cái bất biến (`CASH_SALE`, `QR_SALE`, `CASH_REFUND`, `QR_REFUND`, `CASH_IN`, `CASH_OUT`, `RECONCILIATION_ADJUSTMENT`). Đây là nguồn chân lý duy nhất để tính doanh thu và chốt ca.

### 3.2. Máy trạng thái 7 trạng thái Thanh toán
- `CREATED` → Khởi tạo `PaymentRequest` cục bộ trước khi gửi/hiển thị.
- `PENDING` → Đang chờ thu tiền / chờ webhook xác nhận từ Payment Provider.
- `CONFIRMED` → Thanh toán đã xác thực hợp lệ và `COMMIT` nguyên tử vào SQLite/D1.
- `FAILED` → Thanh toán thất bại (provider từ chối, lỗi cấu hình, bị hủy chủ động trước khi nhận tiền).
- `EXPIRED` → Quá thời gian chờ thanh toán QR (`expires_at` `[PROPOSED: 15 phút]`) mà chưa nhận được xác nhận.
- `NEEDS_REVIEW` → Có tín hiệu tiền/giao dịch bất thường cần Admin đối soát: chuyển sai số tiền, chuyển vào sau khi request `EXPIRED`/`CANCELLED`, hoặc chuyển khoản đến muộn sau khi đơn đã thu tiền mặt.
- `REFUNDED` → Thanh toán từng `CONFIRMED` đã được hoàn trả qua sự kiện bù trừ bởi `ADMIN`.

### 3.3. Quy tắc Chống Thanh toán Trùng (Race Condition giữa Nhân viên & Webhook)
- Kịch bản: Khách quét QR nhưng thấy chậm nên trả tiền mặt, ngay sau đó webhook QR báo tiền đã vào ngân hàng (hoặc ngược lại).
- **Quy tắc bắt buộc:**
  1. Nếu đơn đã `PAID` (đã có `ConfirmedPayment` `CASH`), khi webhook QR đến sau với đúng `payment_ref`:
     - **Không** cộng thêm doanh thu bán hàng cho đơn đó, **không** tạo `PrintJob` tự động lần hai.
     - **Không được làm mất thông tin khoản tiền đã vào ngân hàng:** Hệ thống ghi nhận giao dịch QR vào bảng đối soát / trạng thái `NEEDS_REVIEW` (`LATE_DUPLICATE_TRANSFER`) và cảnh báo ngay trên Admin Dashboard + POS để `ADMIN` xử lý hoàn tiền lại cho khách hoặc hạch toán riêng.
  2. Nếu đơn chưa `PAID`, quá trình chốt `CASH` và quá trình áp dụng `QR CONFIRMED` phải kiểm tra điều kiện nguyên tử (`WHERE status IN ('OPEN', 'PAYMENT_PENDING')` + `UNIQUE(order_id)` trên `confirmed_payments`). Ai `COMMIT` trước thì thắng; nhánh đến sau chuyển sang quy trình xử lý ngoại lệ/đối soát.

---

## 4. Quy tắc Offline & Xác nhận Thủ công QR

### 4.1. Tiền mặt (`CASH`) khi Offline
- Hoạt động **100% offline**: kiểm tra số tiền, tính tiền thừa (`tendered_vnd - total_vnd`), `COMMIT` SQLite nguyên tử, tự động in bill qua `PrintQueue`, và đưa sự kiện vào `sync_outbox` chờ có mạng để đồng bộ lên D1.

### 4.2. Chuyển khoản QR (`BANK_TRANSFER_QR`) khi Offline
- **Khi POS mất Internet lúc tạo đơn:** Không thể gọi Cloud/Provider tạo QR động mới nếu provider yêu cầu kết nối (hoặc nếu dùng VietQR cấu trúc chuẩn tĩnh/bán động vẫn **không thể tự xác minh tiền về** khi mất mạng). Giao diện phải hiển thị cảnh báo rõ: **`"Mất kết nối mạng — Không thể tự động xác minh chuyển khoản QR"`** và gợi ý thu Tiền mặt.
- **Khi POS tạo QR lúc còn mạng rồi mới mất Internet:**
  - Giữ nguyên trạng thái `PENDING / Chưa xác minh (Offline)`.
  - **Cấm tuyệt đối** tự đánh dấu `PAID` hoặc tự in phiếu `"Đã thanh toán"`.
  - Khi mạng phục hồi, POS đồng bộ trạng thái đã được Cloudflare Worker xác thực từ D1 về → `COMMIT` vào SQLite → lúc đó mới tự động in bill.
  - Không làm mất giao dịch đã được Cloud/D1 xác nhận trong lúc POS offline.

### 4.3. Quy trình Xác nhận Thủ công Ngoại lệ (`ADMIN_MANUAL`) `[PROPOSED]`
Chỉ áp dụng khi khách đã chuyển khoản nhưng webhook gặp sự cố kỹ thuật hoặc POS cần xử lý khẩn tại quầy:
- **Quyền hạn:** Chỉ `ADMIN` (xác thực PIN/mật khẩu Admin). `STAFF` không có quyền này.
- **Điều kiện bắt buộc khi xác nhận thủ công:**
  1. Ghi rõ **`confirmation_source = 'ADMIN_MANUAL'`** (phân biệt rõ với `'PROVIDER_WEBHOOK'` trên POS, Admin Dashboard và báo cáo).
  2. Bắt buộc nhập **lý do** (vd: `"Đã kiểm tra biến động số dư trên app ngân hàng chủ quán"`), lưu **`actor_id`**, **`timestamp`** và ghi **`audit_logs`**.
  3. Hiển thị cảnh báo rủi ro rõ ràng trước khi bấm xác nhận (không che giấu nguy cơ tiền chưa thực sự vào tài khoản nếu đối chiếu nhầm).
  4. Nếu webhook thật của provider đến sau cho cùng `payment_ref`, hệ thống đối chiếu khớp số tiền và hợp nhất trạng thái đối soát thay vì cộng doanh thu lần thứ hai.

---

## 5. Quy tắc Quản lý Ca & Đối soát Két tiền (`Shift Reconciliation`)

### 5.1. Công thức Két tiền mặt (Bắt buộc)
Mọi ca làm việc chỉ có 1 trạng thái `SHIFT_OPEN` tại một thời điểm trên máy POS. Khi chốt ca:
```text
expected_cash_vnd =
    opening_float_vnd
  + sum(CASH_SALE trong ca)
  + sum(CASH_IN trong ca)
  - sum(CASH_OUT trong ca)
  - sum(CASH_REFUND trong ca)

variance_vnd = counted_cash_vnd - expected_cash_vnd
```
- **Chuyển khoản QR không nằm trong két tiền mặt:** Tổng `confirmed_qr_vnd` được hiển thị tách biệt để đối soát sao kê ngân hàng, **tuyệt đối không** cộng vào `expected_cash_vnd`.
- **Minh bạch chênh lệch:** Mọi `variance_vnd != 0` đều được lưu và hiển thị tường minh (kèm ghi chú bắt buộc của nhân viên nếu có chênh lệch `[PROPOSED]`).
- **Tập mẫu đối soát chuẩn:** `200.000 + 90.000 - 30.000 - 10.000 + 20.000 = 270.000 ₫`; thực đếm `260.000 ₫` → chênh lệch `-10.000 ₫`; QR `80.000 ₫` không làm thay đổi `expected_cash_vnd`.

### 5.2. Xử lý Giao dịch QR đến muộn sau khi Ca đã đóng `[PROPOSED]`
- Vì ca đã đóng (`SHIFT_CLOSED`) là bản chụp bất biến tại thời điểm bàn giao két:
  - Giao dịch QR xác nhận muộn sau khi ca đóng **không được sửa ngược** tổng tiền của ca cũ đã chốt.
  - Giao dịch được ghi nhận tại thời điểm xác nhận thực tế (`confirmed_at`, thuộc ca đang mở kế tiếp hoặc nhóm đối soát theo ngày `Asia/Ho_Chi_Minh` của giao dịch ngân hàng), đồng thời gắn liên kết tới `order_id` gốc và đánh dấu `LATE_AFTER_SHIFT_CLOSE` để Admin đối soát trên báo cáo. *(Chủ dự án sẽ chốt quy tắc hạch toán báo cáo theo ngày tạo đơn hay ngày tiền về tại `DECISIONS.md`.)*

---

## 6. Bảng Đặc tả 11 Tình huống Sự cố Bắt buộc

| # | Tình huống sự cố | Hành vi bắt buộc của hệ thống | Trạng thái kết quả & Khôi phục |
|---|---|---|---|
| **1** | **Mất điện giữa lúc thanh toán** | • Trước `COMMIT`: chưa ghi nhận đơn/thanh toán/in.<br>• Sau `COMMIT` (`WAL + FULL`): dữ liệu đơn, ledger, outbox và `PrintJob` còn nguyên trên đĩa. | Mở máy lại không mất đơn đã `COMMIT`; đơn chưa `COMMIT` vẫn còn ở `OPEN`/`DRAFT` để thao tác lại. |
| **2** | **SQLite `COMMIT` lỗi** | Rust trả lỗi ngay cho UI; hủy toàn bộ transaction; không tạo `ConfirmedPayment`; không tạo `PrintJob`; không báo thành công giả. | Đơn giữ nguyên `OPEN`, dữ liệu giỏ hàng không bị xóa, hiện thông báo lỗi + hướng xử lý. |
| **3** | **Ổ đĩa đầy (`SQLITE_FULL`)** | `COMMIT` thất bại an toàn; cảnh báo lỗi nghiêm trọng đỏ trên POS; chặn tạo giao dịch mới giả lập; tạm dừng ghi backup mới không hợp lệ. | Không xác nhận thu tiền; hướng dẫn giải phóng dung lượng / kiểm tra ổ đĩa. |
| **4** | **Nhân viên nhấn nút thanh toán liên tục (Double-click)** | UI khóa nút ngay bằng trạng thái `loading` + Rust kiểm tra `idempotency_key` & ràng buộc `UNIQUE(order_id)` trên `confirmed_payments`. | Chỉ có tối đa **1** giao dịch tiền và **1** `AUTO_RECEIPT` được tạo. |
| **5** | **Ứng dụng crash (trong lúc thanh toán hoặc đang in)** | • Crash trong SQLite tx → tự rollback.<br>• Crash sau `COMMIT` khi `PrintJob` đang `PRINTING` → khi khởi động lại, chuyển `PRINTING` → `PRINT_UNKNOWN`. | Tiền an toàn; `PrintQueue` hiển thị `PRINT_UNKNOWN` nhắc nhân viên kiểm tra bill giấy trước khi bấm `"In lại"`. |
| **6** | **Webhook gửi trùng (`Duplicate webhook`)** | Cloudflare Worker kiểm tra `provider_tx_id` / `event_id` duy nhất và `payload_hash` trong D1; POS cũng dedup khi sync về. | Trả HTTP `200 OK (already_processed)` cho provider; **0** doanh thu thêm; **0** `PrintJob` tự động mới. |
| **7** | **Webhook đến chậm (sau khi hết hạn hoặc đã trả tiền mặt)** | Không tự động cộng doanh thu lần hai nếu đơn đã `PAID`; nếu request đã `EXPIRED`/`CANCELLED` hoặc đơn đã thu `CASH` → đưa vào `NEEDS_REVIEW`. | Bảo toàn đầy đủ thông tin khoản tiền vào tài khoản để Admin hoàn hoặc đối soát. |
| **8** | **Cloudflare tạm lỗi (5xx / D1 error)** | Worker trả lỗi cho provider (để provider retry theo cơ chế webhook) hoặc lưu raw webhook log nếu được; POS giữ `sync_outbox` ở `PENDING_SYNC` / `FAILED_SYNC` để retry backoff. | Không mất đơn tiền mặt offline; không đánh mất webhook đối với retry; Dashboard cảnh báo lỗi. |
| **9** | **POS mất `ACK` sau khi Cloud đã ghi D1** | POS retry gửi lại cùng `event_id` và `idempotency_key`; Worker đối chiếu thấy `event_id` + `payload_hash` đã tồn tại → trả lại `ACK` thành công mà không ghi lặp. | `sync_outbox` chuyển sang `CLOUD_ACKNOWLEDGED`; D1 không trùng dữ liệu. |
| **10** | **Máy in lỗi / hết giấy / mất kết nối** | `Printer Service` tách khỏi `Payment Service`: `PrintJob` chuyển `PRINT_FAILED`, hiện banner lỗi + nút `"In lại"`, **tuyệt đối không rollback thanh toán**. | Đơn vẫn `PAID`, tiền vẫn ghi nhận, nhân viên khắc phục máy in và in lại bản `"BẢN SAO"`. |
| **11** | **Khách chuyển khoản sai số tiền** | Worker so sánh `received_amount_vnd != expected_amount_vnd` → ghi nhận giao dịch vào D1 với trạng thái **`NEEDS_REVIEW`** (`AMOUNT_MISMATCH`), **không** tự chuyển đơn thành `PAID` và **không** tự in bill `"Đã thanh toán"`. | POS & Admin hiện cảnh báo rõ số tiền thực nhận vs kỳ vọng để Admin xử lý thu bù/hoàn trả. |
