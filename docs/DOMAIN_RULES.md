# BrewPOS V1 — Quy tắc Miền & Bất biến Cốt lõi (`DOMAIN_RULES.md`)

- **Phiên bản tài liệu:** `1.0 (BP-01 Draft — Awaiting Owner Acceptance)`
- **Ngày lập:** `2026-11-30 (+07:00)`
- **Vai trò tài liệu:** Bản tóm tắt chuẩn hóa các bất biến miền cốt lõi phục vụ đối chiếu nhanh cho `BP-01` (`TC-BP01-02` theo [`docs/ROADMAP.md`](ROADMAP.md) & [`docs/testcases/PHASE_0.md`](testcases/PHASE_0.md)). Chi tiết đầy đủ và toàn bộ kịch bản nghiệp vụ nằm tại tài liệu chính thức [`BUSINESS_RULES.md`](BUSINESS_RULES.md) — **hai tài liệu hoàn toàn đồng nhất, không có quy tắc mâu thuẫn**.

---

## 1. Bảy Bất biến Bất khả Xâm phạm (Hard Domain Invariants)

1. **Đơn vị tiền tệ `INTEGER VND`:** Mọi giá trị tiền tệ là số nguyên VND (`i64` / `INTEGER`), không dùng số thực dấu phẩy động (`float`/`REAL`), định dạng hiển thị qua `Intl.NumberFormat('vi-VN')` kèm `\u00A0₫` và `tabular-nums`. *(Xem [`BUSINESS_RULES.md`](BUSINESS_RULES.md) Mục 1.1)*
2. **Giá bất biến theo Snapshot đơn hàng:** Đơn đã lưu/xác nhận giữ nguyên snapshot tên món, giá gốc, size, topping tại thời điểm bán; chỉnh sửa menu trên Admin không làm thay đổi lịch sử tài chính. *(Xem [`BUSINESS_RULES.md`](BUSINESS_RULES.md) Mục 1.2)*
3. **Sổ cái chỉ ghi thêm (`Immutable Financial Ledger`):** Mọi ghi nhận tiền (`SALE`, `REFUND`, `CASH_IN`, `CASH_OUT`) chỉ append vào `FinancialLedgerEntry`; cấm sửa hoặc xóa bản ghi đã thanh toán. Hoàn tiền phải qua sự kiện bù trừ độc lập có phân quyền `ADMIN` và audit log. *(Xem [`BUSINESS_RULES.md`](BUSINESS_RULES.md) Mục 1.6–1.7)*
4. **Thanh toán nguyên tử & Trung thực trạng thái:** Thanh toán `CASH` hoặc áp dụng `QR CONFIRMED` trên POS phải ghi `Order` + `ConfirmedPayment` + `FinancialLedgerEntry` + `SyncOutboxEvent` + `PrintJob` trong cùng 1 SQLite transaction (`WAL` + `synchronous = FULL`). Cấm báo thành công trước khi `COMMIT` hoàn tất. *(Xem [`BUSINESS_RULES.md`](BUSINESS_RULES.md) Mục 1.4)*
5. **Chống trùng giao dịch & Idempotency:** Mọi sự kiện mang `event_id` duy nhất, `idempotency_key`, `payload_hash`. Một đơn hàng chỉ có tối đa 1 `ConfirmedPayment` ở trạng thái `CONFIRMED`. Double-click, retry mất ACK hay webhook gửi lặp không được cộng doanh thu hai lần và không tạo thêm `PrintJob` tự động. *(Xem [`BUSINESS_RULES.md`](BUSINESS_RULES.md) Mục 1.5, 1.9, 3.3)*
6. **Xác nhận QR chỉ từ nguồn xác thực & Không mất tiền sai/muộn:** Chỉ xác nhận QR qua webhook đã xác thực chữ ký/nguồn của Payment Provider trên Cloudflare Worker (hoặc thao tác `ADMIN_MANUAL` có audit log & cảnh báo rõ). Chuyển sai số tiền hoặc đến muộn sau khi đã trả tiền mặt đi vào `NEEDS_REVIEW` để đối soát, không tự `PAID` và không làm mất dấu vết tiền đã vào ngân hàng. *(Xem [`BUSINESS_RULES.md`](BUSINESS_RULES.md) Mục 3.2–3.3, 4.2–4.3)*
7. **Tách biệt Máy in khỏi Giao dịch & Quản lý Ca chính xác:** `Printer Service` chạy ngoài SQLite transaction; lỗi máy in (`PRINT_FAILED` / `PRINT_UNKNOWN`) không hủy thanh toán đã `COMMIT`; in lại tạo `"BẢN SAO"` và `0` doanh thu mới. Chốt ca tính `expected_cash = opening_float + CASH_SALE + CASH_IN - CASH_OUT - CASH_REFUND` (không cộng chuyển khoản QR vào két tiền mặt), chuẩn múi giờ `Asia/Ho_Chi_Minh`. *(Xem [`BUSINESS_RULES.md`](BUSINESS_RULES.md) Mục 1.3, 5 & [`PRINTING_ARCHITECTURE.md`](PRINTING_ARCHITECTURE.md))*

---

## 2. Bản đồ Tham chiếu Nhanh sang Tài liệu Chi tiết

| Chủ đề miền | Tài liệu & Mục chính |
|---|---|
| Vòng đời đơn (`DRAFT`, `OPEN`, `PAYMENT_PENDING`, `PAID`, `CANCELLED`, `REFUNDED`) | [`BUSINESS_RULES.md`](BUSINESS_RULES.md) Mục 2 |
| 4 thực thể thanh toán & 7 trạng thái (`CREATED`..`REFUNDED`) | [`BUSINESS_RULES.md`](BUSINESS_RULES.md) Mục 3 · [`PAYMENT_FLOW.md`](PAYMENT_FLOW.md) |
| Offline Cash, Offline QR & Xác nhận thủ công Admin | [`BUSINESS_RULES.md`](BUSINESS_RULES.md) Mục 4 · [`PAYMENT_FLOW.md`](PAYMENT_FLOW.md) |
| Công thức chốt ca & giao dịch đến muộn | [`BUSINESS_RULES.md`](BUSINESS_RULES.md) Mục 5 |
| Hàng đợi in bền vững (`PRINT_PENDING`..`PRINT_UNKNOWN`) | [`PRINTING_ARCHITECTURE.md`](PRINTING_ARCHITECTURE.md) |
| 11 kịch bản sự cố tài chính/đồng bộ/máy in | [`BUSINESS_RULES.md`](BUSINESS_RULES.md) Mục 6 |
