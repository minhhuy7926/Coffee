# BrewPOS V1 — Kiến trúc Tự động In Hóa đơn & Hàng đợi In (`PRINTING_ARCHITECTURE.md`)

- **Phiên bản tài liệu:** `1.0 (BP-01 Draft — Awaiting Owner Acceptance)`
- **Ngày lập:** `2026-11-30 (+07:00)`
- **Tài liệu liên quan:** [`REQUIREMENTS.md`](REQUIREMENTS.md) · [`BUSINESS_RULES.md`](BUSINESS_RULES.md) · [`PAYMENT_FLOW.md`](PAYMENT_FLOW.md) · [`ARCHITECTURE.md`](ARCHITECTURE.md) · [`DECISIONS.md`](DECISIONS.md)

---

## 1. Kiến trúc Tách biệt `Printer Service` khỏi `Payment Service`

Để đảm bảo sự cố phần cứng máy in nhiệt không bao giờ làm mất tiền hay hỏng giao dịch tài chính, `Printer Service` được thiết kế độc lập hoàn toàn với `Payment Service` và giao tiếp thông qua hàng đợi bền vững **`print_jobs`** trong SQLite:

```mermaid
flowchart LR
  PAY["Payment Service (Rust)"] -->|"Cung 1 SQLite Tx (sau COMMIT)"| PQ[("Bang print_jobs trong SQLite")]
  REPRINT["Reprint Command + Audit Log"] -->|"Tao job REPRINT"| PQ
  PQ -->|"Doc job PRINT_PENDING"| PW["Print Worker (Async, ngoai SQLite Tx)"]
  PW -->|"Printer Abstraction (58mm / 80mm)"| WIN["Windows Spooler / USB / LAN ESC-POS"]
  WIN -->|"Ket qua driver / loi"| PW
  PW -->|"Cap nhat PRINTED / PRINT_FAILED / PRINT_UNKNOWN"| PQ
```

---

## 2. Hàng đợi In Bền vững (`print_jobs`) & Máy trạng thái

### 2.1. Năm trạng thái của `PrintJob`
```mermaid
stateDiagram-v2
  [*] --> PRINT_PENDING: Payment COMMIT OK (AUTO_RECEIPT) hoac Nhan vien In lai (REPRINT)
  PRINT_PENDING --> PRINTING: Print Worker nhan xu ly job
  PRINTING --> PRINTED: Driver xac nhan gui lenh in thanh cong
  PRINTING --> PRINT_FAILED: Driver bao loi / mat ket noi / het giay / timeout
  PRINTING --> PRINT_UNKNOWN: Ung dung crash hoac mat dien khi dang PRINTING
  PRINT_FAILED --> PRINT_PENDING: Nhan vien bam "Thu in lai" (job moi hoac retry co kiem soat)
```

### 2.2. Mười một (11) Nguyên tắc Bắt buộc
1. **Chỉ tạo `PrintJob` tự động khi thanh toán hợp lệ:** `AUTO_RECEIPT` chỉ được chèn vào `print_jobs` bên trong cùng SQLite transaction ghi nhận `ConfirmedPayment`.
2. **Tối đa 1 Auto-Print Job logic cho mỗi thanh toán:** Bảng `print_jobs` có ràng buộc duy nhất `UNIQUE(idempotency_key)` (với `AUTO_RECEIPT`, `idempotency_key = "auto_receipt:" + confirmed_payment_id`). Webhook trùng hoặc sync lặp không bao giờ tạo job in tự động thứ hai.
3. **Định danh duy nhất:** Mỗi `PrintJob` có `print_job_id` duy nhất, `order_id`, `confirmed_payment_id`, `job_type` (`AUTO_RECEIPT` | `REPRINT` | `TEST_PRINT`), `copy_number` (`0` cho bản gốc tự động, `>= 1` cho `"BẢN SAO"`), `attempt_count`, `last_error`.
4. **Thực thi bên ngoài SQLite Transaction:** `Print Worker` chỉ đọc và gửi dữ liệu sang Windows printer driver **sau khi** transaction thanh toán đã `COMMIT` thành công.
5. **Lỗi máy in không rollback thanh toán:** Nếu máy in tắt nguồn, hết giấy, rút cáp hoặc driver báo lỗi, giao dịch thanh toán (`Order = PAID`, `ConfirmedPayment`, `FinancialLedgerEntry`, `SyncOutbox`) giữ nguyên 100%; UI hiển thị cảnh báo lỗi máy in kèm nút thử in lại.
6. **Không tự in lặp vô hạn:** Nếu driver trả lỗi, chỉ thử lại giới hạn an toàn hoặc dừng ngay ở `PRINT_FAILED` để tránh kẹt hàng đợi hoặc phun hàng chục tờ giấy khi máy in bị treo (`[PROPOSED: tối đa 1 lần gọi driver/job cho thao tác in, retry thủ công bởi nhân viên]`).
7. **Cho phép in lại thủ công:** Nhân viên/Admin có thể bấm **`"In lại hóa đơn"`** cho bất kỳ đơn đã `PAID`.
8. **Nhãn phân biệt bản in lại:** Mọi `PrintJob` loại `REPRINT` bắt buộc render tiêu đề/dòng nổi bật **`"=== BẢN SAO ==="`** (hoặc `"BẢN SAO"`) trên phiếu in.
9. **Audit log cho thao tác in lại:** Mỗi lần in lại phải ghi bản ghi `audit_logs` (`actor_id`, `order_id`, `print_job_id`, `timestamp`, `reason`), và **tuyệt đối không** tạo thêm `ConfirmedPayment` hay `FinancialLedgerEntry`.
10. **Phục hồi an toàn sau crash (`PRINT_UNKNOWN`):** Khi BrewPOS khởi động lại, mọi `PrintJob` còn kẹt ở trạng thái `PRINTING` từ phiên trước được chuyển sang **`PRINT_UNKNOWN`** (thay vì tự động in lại mù quáng), hiển thị cảnh báo trên Print Queue: *"Không xác định bill đã ra giấy trước khi tắt máy hay chưa — vui lòng kiểm tra máy in trước khi bấm In lại"*.
11. **Không tuyên bố bảo đảm `exactly-once physical printing`:** Do đặc thù phần cứng máy in nhiệt không có cơ chế xác nhận đã cắt giấy nguyên tử hai pha với hệ điều hành, hệ thống chỉ bảo đảm **at-most-once auto-print dispatch** ở tầng phần mềm (`PRINT_PENDING` → `PRINTING`) và minh bạch trạng thái `PRINT_UNKNOWN` khi xảy ra sự cố nguồn điện/crash.

---

## 3. Trừu tượng hóa Máy in Windows (`Windows Thermal Printer Abstraction`)

- **Phạm vi hỗ trợ:** Máy in nhiệt phổ biến trên Windows (`58mm` — khoảng `32` ký tự/dòng monospace và `80mm` — khoảng `48` ký tự/dòng monospace `[PROPOSED]`) thông qua Windows Print Spooler hoặc gửi lệnh ESC/POS (qua cổng USB / Virtual COM / LAN TCP/IP tùy cấu hình máy in của quán).
- **Xử lý tiếng Việt trên bill nhiệt:** Cần đánh giá và kiểm chứng trên máy in thực tế (`WINDOWS_REAL`) khả năng in tiếng Việt UTF-8 / bảng mã máy in hoặc render dạng raster/bitmap từ font chuẩn trên Windows để tránh lỗi vỡ dấu tiếng Việt.
- **Tác động đa nền tảng (`MACOS_DEV` vs `WINDOWS_REAL`):**
  - Trên `MACOS_DEV`: Có thể kiểm thử logic tạo `PrintJob`, chống trùng `idempotency_key`, chuyển trạng thái `PRINT_UNKNOWN` khi restart, audit log in lại và xem trước mẫu bill (Receipt Preview).
  - Trên `WINDOWS_REAL`: Bắt buộc kiểm chứng driver Windows thực tế và chất lượng bản in giấy `58mm/80mm` trước nghiệm thu phát hành (`BP-14`, `BP-32`).

---

## 4. Thiết kế Nội dung Phiếu Thanh toán (`Receipt Layout`)

### 4.1. Danh sách 18 thành phần bắt buộc trên phiếu
1. **Tên quán** (cấu hình cửa hàng)
2. **Địa chỉ / Số điện thoại** (hiển thị nếu được Admin cấu hình)
3. **Nhãn bản in lại `"BẢN SAO"`** *(chỉ hiển thị khi `job_type = REPRINT`)*
4. **Mã đơn hàng** (vd: `#BP-20261130-0012`)
5. **Ngày giờ thanh toán** (`DD/MM/YYYY HH:mm:ss`, múi giờ `Asia/Ho_Chi_Minh`)
6. **Tên nhân viên thu ngân**
7. **Hình thức phục vụ:** Số bàn (`Bàn 05`) hoặc `Mang đi`
8. **Danh sách món** (từ snapshot lúc bán)
9. **Size và Topping** (hiển thị rõ dưới tên món, không cắt cụt)
10. **Số lượng**
11. **Đơn giá** (`INTEGER VND`, `vi-VN`)
12. **Thành tiền từng dòng**
13. **Giảm giá** (hiển thị nếu `discount_vnd > 0`)
14. **Tổng thanh toán** (`total_vnd`, nổi bật)
15. **Phương thức thanh toán** (`Tiền mặt` hoặc `Chuyển khoản QR`)
16. **Tiền khách đưa & Tiền thừa** *(hiển thị nếu là `CASH`)*
17. **Mã tham chiếu giao dịch** *(hiển thị nếu là `BANK_TRANSFER_QR`)*
18. **Trạng thái `"Đã thanh toán"`** + **Lời cảm ơn** (kèm chú thích phiếu bán lẻ)

### 4.2. Minh họa Bố cục Khổ 80mm / 58mm
```text
           BREWPOS COFFEE
     [Dia chi quan - SDT quan]
----------------------------------------
       PHIEU THANH TOAN (BAN SAO)*
Ma don: #BP-20261130-0012
Ngay:   30/11/2026 14:25:10
Thu ngan: Minh An   | Phuc vu: Ban 05
----------------------------------------
Mon                  SL   D.Gia   T.Tien
Ca phe sua da (L)     2  30.000   60.000
 + Tran chau trang       10.000   10.000
----------------------------------------
Tam tinh:                       70.000 d
Giam gia:                            0 d
TONG CONG:                      70.000 d
----------------------------------------
Phuong thuc: Tien mat
Khach dua:                     100.000 d
Tien thua:                      30.000 d
[Hoac neu QR: Ma tham chieu: BP0012...]
Trang thai: DA THANH TOAN
----------------------------------------
   Cam on quy khach va hen gap lai!
  (Phieu thanh toan ban le noi bo)
```
*\*Dòng `(BAN SAO)` chỉ in khi `job_type = REPRINT`.*

### 4.3. Phân biệt Pháp lý
Phiếu thanh toán nhiệt này là **phiếu thanh toán / biên nhận bán lẻ nội bộ của cửa hàng** phục vụ vận hành quầy cà phê; **không tự tuyên bố và không thay thế hóa đơn điện tử có giá trị pháp lý** theo quy định của cơ quan thuế.

---

## 5. Cấu hình In Hóa đơn trên POS (`ADMIN`)

| Tùy chọn cấu hình | Giá trị mặc định `[PROPOSED]` | Quyền chỉnh sửa | Hành vi hệ thống |
|---|---|---|---|
| **Tự động in sau thanh toán** | **`ON`** (Bật) | `ADMIN` | Khi `ON`, mọi thanh toán `CONFIRMED` tự động tạo 1 `PrintJob(AUTO_RECEIPT)`. Admin có thể tắt `OFF` nếu tạm hết giấy/bảo trì mà không cần sửa code. |
| **Máy in mặc định** | Chưa chọn / System Default | `ADMIN` | Chọn từ danh sách máy in phát hiện trên Windows. |
| **Khổ giấy** | `80mm` (hỗ trợ `58mm` / `80mm`) | `ADMIN` | Điều chỉnh độ rộng dòng/template render tương ứng. |
| **Thao tác kiểm tra & vận hành** | — | `ADMIN` (cấu hình/In thử), `STAFF`+`ADMIN` (Xem trước / In lại / Xem lỗi & Print Queue) | Hỗ trợ `"In thử"`, `"Xem trước bill"`, `"In lại"`, hiển thị lỗi máy in chi tiết và danh sách trạng thái trong **Print Queue**. |
