# BrewPOS — Tài liệu Vận hành Ca làm & Két tiền mặt (P0 · Schema v13)

Tài liệu này mô tả quy trình vận hành chuẩn cho luồng **Mở ca, Bàn giao ca, Xử lý chênh lệch két, Chốt ca và Khôi phục sau sự cố (crash)** trên ứng dụng desktop `BrewPOS Terminal` (Windows, SQLite v13).

---

## 1. Quy chuẩn nghiệp vụ & Khung giờ ca mặc định

| Loại ca (`shift_type`) | Khung giờ dự kiến | Qua nửa đêm (`crosses_midnight`) | Lưu ý |
| :--- | :--- | :---: | :--- |
| **Ca sáng (`SANG`)** | `06:30 – 14:00` | Không | — |
| **Ca chiều (`CHIEU`)** | `14:00 – 21:30` | Không | — |
| **Ca tối (`TOI`)** | `21:30 – 02:00` | Có (`1`) | Hỗ trợ bán hàng xuyên qua 00:00 mà không phải đóng/mở lại giữa đêm |
| **Ca khác (`KHAC`)** | Tự nhập `HH:MM – HH:MM` | Tự phát hiện nếu `end <= start` | Dùng cho ca tăng cường / sự kiện |

**Nguyên tắc bất biến:**
1. **Giờ mở ca thực tế (`opened_at`)** luôn do backend Rust/SQLite ghi theo thời điểm `COMMIT`, không tin đồng hồ do form frontend gửi.
2. **Danh tính nhân viên (`opened_by_staff_id`, `opened_by_name_snapshot`)** luôn được Rust suy ra từ `session_token` đã xác thực trong `staff_sessions` + `staff_accounts`. Tên hiển thị tại thời điểm mở ca được chụp (snapshot) để việc đổi tên nhân viên về sau **không làm thay đổi lịch sử ca cũ**.
3. **Chỉ duy nhất một ca ở trạng thái `SHIFT_OPEN`** tại mọi thời điểm (ràng buộc `idx_cash_shifts_single_open` ở SQLite).
4. **Tiền quỹ đầu ca và chênh lệch két không phải doanh thu**; thanh toán chuyển khoản QR đã xác nhận không làm tăng tiền mặt dự kiến trong két.

---

## 2. Quy trình 1 — Mở ca ngay sau khi Nhân viên đăng nhập

1. Nhân viên (`STAFF`) đăng nhập bằng tên đăng nhập và mật khẩu tại màn đăng nhập.
2. Hệ thống tự động truy vấn `get_shift_opening_context` từ SQLite cục bộ:
   - **Nếu chưa có ca mở:** hiển thị bắt buộc màn **"Kiểm tra và mở ca"** trước khi vào quầy bán hàng.
   - **Nếu đang có ca mở do chính nhân viên đó phụ trách:** hiển thị thông tin ca hiện tại (mã ca, loại ca, giờ mở, quỹ đầu ca) và nút **"Tiếp tục bán hàng"**.
   - **Nếu đang có ca mở do nhân viên khác (hoặc ca lịch sử trước v13):** **không tạo ca thứ hai**; chuyển sang luồng **Nhận bàn giao ca** (Mục 3).
   - **Nếu người đăng nhập là `ADMIN`:** được phép vào thẳng màn quản trị mà không bị ép mở ca bán hàng.
3. Trên màn mở ca:
   - Chọn loại ca (`Sáng / Chiều / Tối / Khác`).
   - Đối chiếu **mốc tham khảo ca trước** (`reference_handover_vnd` — tiền thực đếm lúc chốt ca gần nhất). Mốc này chỉ mang tính tham khảo vì chủ quán có thể đã rút hoặc bổ sung tiền giữa hai ca.
   - Đếm tiền mặt thực có trong két và nhập số nguyên VND (`>= 0`).
   - Kiểm tra phần **Tóm tắt trước khi mở ca** (người trực, ca, khung giờ, mốc tham khảo, tiền thực đếm, chênh lệch, ghi chú) rồi bấm **"Xác nhận mở ca"**.
4. Nút **"Xác nhận mở ca"** sử dụng `idempotency_key` để chống bấm lặp và chỉ chuyển vào màn POS sau khi SQLite `COMMIT` thành công. Nếu có lỗi DB/phiên, dữ liệu form được giữ nguyên để thử lại.

---

## 3. Quy trình 2 — Bàn giao ca giữa các nhân viên

Khi ca đang mở thuộc người khác (hoặc ca cũ trước nâng cấp v13 chưa ghi người mở):

1. Nhân viên vào trực đếm lại tiền mặt thực tế trong két.
2. Nhập số tiền đếm được và ghi chú bàn giao (bắt buộc nếu có lưu ý/chênh lệch).
3. Bấm **"Nhận bàn giao ca"**:
   - Backend chạy trong 1 transaction: ghi 1 bản ghi **append-only** vào bảng `cash_shift_handovers` (`from_staff_id`, `to_staff_id`, `counted_cash_vnd`, `expected_cash_vnd`, `variance_vnd`, `note`, `handed_over_at`) và cập nhật `current_staff_id` / `current_staff_name_snapshot` trên ca hiện hành.
   - **Không ghi đè** `opened_by_staff_id`, `opened_at`, `opening_float_vnd` (bảo vệ bằng trigger `cash_shift_opening_meta_immutable`).
   - Nếu có chênh lệch lúc bàn giao (`variance_vnd != 0`), ca được gắn cờ `needs_admin_review = 1` (**CẦN ADMIN DUYỆT**).

---

## 4. Quy trình 3 — Xử lý thiếu / thừa tiền két

1. **Lúc mở ca:** Nếu `tiền thực đếm != mốc chốt ca trước`, hệ thống tự tính `opening_variance_vnd = opening_float_vnd - reference_handover_vnd` và **bắt buộc nhập lý do** (`opening_note`).
   - Theo quyết định của chủ quán: hệ thống **cho phép mở ca để không gián đoạn bán hàng**, đồng thời tự động gắn cờ `needs_admin_review = 1` (**CẦN ADMIN DUYỆT**).
   - **Không bao giờ tự sửa ca cũ** và **không tính khoản thiếu/thừa thành doanh thu**.
2. **Lúc chốt ca:** Nhập tiền mặt thực đếm cuối ca (`counted_cash_vnd`) và ghi chú. Backend tính `expected_cash_vnd = opening_float_vnd + cash_sales - cash_refunds` và `variance_vnd = counted_cash_vnd - expected_cash_vnd`. Mọi chênh lệch đều được ghi rõ vào `cash_shifts` và `audit_events`.
3. **Admin đối soát:** Quản trị viên kiểm tra danh sách ca có cờ `CẦN ADMIN DUYỆT` hoặc có `variance_vnd != 0` để xác minh nguyên nhân (rút quỹ, bổ sung tiền lẻ, nhầm tiền thối).

---

## 5. Quy trình 4 — Khôi phục sau mất điện / Crash ứng dụng

1. Toàn bộ thao tác mở ca, bàn giao, thu tiền, chốt ca đều chạy trong **SQLite WAL + `synchronous = FULL`** với `idempotency_key`:
   - Nếu máy tắt đột ngột **trước khi `COMMIT`**: giao dịch tự rollback hoàn toàn; mở lại app sẽ thấy màn mở ca bình thường, không sinh ca rác.
   - Nếu máy tắt đột ngột **sau khi `COMMIT`**: ca vẫn còn nguyên vẹn trong SQLite; nhân viên đăng nhập lại sẽ thấy đúng ca đang mở để bấm **"Tiếp tục bán hàng"** mà không tạo ca trùng.
2. **An toàn sao lưu & Rollback trước khi nâng cấp schema (v12 → v13):**
   - Đóng hẳn `brewpos-terminal.exe`.
   - Tạo bản sao nhất quán bằng `PRAGMA wal_checkpoint(TRUNCATE)` + `VACUUM INTO <backup.sqlite>` và kiểm tra `PRAGMA integrity_check` + checksum SHA-256.
   - Chạy thử bản build mới trên **bản sao độc lập** (qua `BREWPOS_TEST_DB_PATH`) để xác nhận `schema_version = 13`, `integrity_check = ok`, `foreign_key_check = 0` và toàn bộ ca/đơn/tài khoản lịch sử còn nguyên.
   - Nếu cần rollback về v12: đóng app, sao chép ngược bản sao v12 đã kiểm checksum về `%APPDATA%\com.brewpos.terminal\brewpos.sqlite` (xóa các tệp `-wal`/`-shm` cũ nếu còn) và khởi động lại bản v12.

---

## 6. Ghi chú giới hạn RBAC thu tiền hiện tại

- Theo quy định hiện hành trong `docs/BUSINESS_RULES.md` và `docs/PROGRESS.md`, **cổng nghiệm thu bán hàng tiền thật vẫn được giữ nguyên** cho đến khi hoàn tất duyệt các bước BP-13, BP-14 và BP-32 với bảng giá thật của quán.
- Trong phạm vi vận hành thử nghiệm/pilot hiện tại, backend yêu cầu **phải có ca `SHIFT_OPEN` hợp lệ** trước mọi giao dịch thu tiền mặt; nhân viên (`STAFF`) bị chặn sửa giá gốc và chặn chiết khấu thủ công ở tầng Rust/SQLite.
