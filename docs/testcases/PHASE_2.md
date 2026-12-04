# Phase 2 — POS tài chính chạy offline

**Phạm vi:** BP-08 đến BP-15. **Gate:** Các test P0 về SQLite, thanh toán, ledger, outbox, chốt ca và giả lập lỗi phải PASS trên môi trường phù hợp.

Các ca kiểm thử dưới đây là **kịch bản chưa chạy**. Mỗi bước phải chỉ chạy các TC thuộc phạm vi được cấp quyền.

## BP-08

### TC-BP08-01 — Migration chạy lặp an toàn

- **Ưu tiên / hình thức:** `P0` · `AUTO`
- **Điều kiện trước:** SQLite test database mới
- **Thao tác:** Chạy migration 2 lần; đọc schema_version; chạy integrity_check.
- **Kết quả mong đợi:** Lần 2 không lỗi/nhân dữ liệu; integrity_check=ok.
- **Minh chứng phải nộp:** migrations test output
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

### TC-BP08-02 — WAL, FULL và FK

- **Ưu tiên / hình thức:** `P0` · `AUTO`
- **Điều kiện trước:** SQLite database đã tạo
- **Thao tác:** Đọc các PRAGMA; thử chèn bản ghi vi phạm foreign key.
- **Kết quả mong đợi:** WAL + synchronous=FULL được cấu hình đúng; FK vi phạm bị từ chối.
- **Minh chứng phải nộp:** SQLite PRAGMA/test log
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

### TC-BP08-03 — Dữ liệu tồn tại sau restart

- **Ưu tiên / hình thức:** `P0` · `MANUAL`
- **Điều kiện trước:** SQLite test có bản ghi có chủ đích
- **Thao tác:** Tạo bản ghi, đóng app, mở lại, kiểm tra bản ghi.
- **Kết quả mong đợi:** Dữ liệu không mất và không bị seed lại.
- **Minh chứng phải nộp:** before/after DB inspection
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

## BP-09

### TC-BP09-01 — Seed chỉ chạy khi database mới

- **Ưu tiên / hình thức:** `P0` · `AUTO`
- **Điều kiện trước:** Có DB mới và DB đã sửa menu
- **Thao tác:** Khởi động DB mới, sửa món, khởi động lại.
- **Kết quả mong đợi:** Seed khởi tạo ở DB mới; không ghi đè giá/tên đã sửa.
- **Minh chứng phải nộp:** integration test
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

### TC-BP09-02 — CRUD catalog sau restart

- **Ưu tiên / hình thức:** `P0` · `HYBRID`
- **Điều kiện trước:** Đã có menu SQLite
- **Thao tác:** Tạo món, sửa giá, tạm ẩn món, khởi động lại ứng dụng.
- **Kết quả mong đợi:** Thay đổi tồn tại trong SQLite, UI phản ánh đúng.
- **Minh chứng phải nộp:** DB query + screenshots
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

### TC-BP09-03 — Dữ liệu demo không lẫn dữ liệu thật

- **Ưu tiên / hình thức:** `P0` · `REVIEW`
- **Điều kiện trước:** Database và app dùng chế độ phát triển
- **Thao tác:** Kiểm tra nhãn/flags seed và luồng import.
- **Kết quả mong đợi:** Không trộn seed vào dữ liệu bán thật ngoài lần khởi tạo được phê duyệt.
- **Minh chứng phải nộp:** config + migration review
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

## BP-10

### TC-BP10-01 — Lưu mở lại đơn chưa thanh toán

- **Ưu tiên / hình thức:** `P0` · `HYBRID`
- **Điều kiện trước:** SQLite + menu hoạt động
- **Thao tác:** Tạo đơn 2 món tùy chọn; lưu; đóng app; mở lại đơn.
- **Kết quả mong đợi:** Tất cả món, số lượng, ghi chú, tổng tiền khôi phục chính xác.
- **Minh chứng phải nộp:** UI trace + DB snapshots
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

### TC-BP10-02 — Snapshot đơn giá bất biến

- **Ưu tiên / hình thức:** `P0` · `AUTO`
- **Điều kiện trước:** Đơn OPEN với món giá 30.000đ
- **Thao tác:** Lưu đơn snapshot, đổi giá menu 35.000đ, mở lại đơn.
- **Kết quả mong đợi:** Giá item trong đơn giữ theo chính sách đã chốt, không tự sửa lịch sử.
- **Minh chứng phải nộp:** DB test
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

### TC-BP10-03 — Trạng thái đơn hợp lệ

- **Ưu tiên / hình thức:** `P0` · `AUTO`
- **Điều kiện trước:** Định nghĩa state machine
- **Thao tác:** Thử chuyển DRAFT→OPEN, PAID→DRAFT, CANCELLED→PAID.
- **Kết quả mong đợi:** Cho phép chuyển hợp lệ; từ chối chuyển không hợp lệ.
- **Minh chứng phải nộp:** state transition tests
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

## BP-11

### TC-BP11-01 — Thanh toán nguyên tử

- **Ưu tiên / hình thức:** `P0` · `AUTO`
- **Điều kiện trước:** SQLite test + failpoint sẵn sàng
- **Thao tác:** Bắt đầu thanh toán; ép lỗi ở bước ledger/outbox trước COMMIT.
- **Kết quả mong đợi:** Không có PAID, payment hoặc ledger lẻ; toàn bộ rollback.
- **Minh chứng phải nộp:** failure injection + DB assertions
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

### TC-BP11-02 — Chống bấm trùng thanh toán

- **Ưu tiên / hình thức:** `P0` · `AUTO`
- **Điều kiện trước:** Đơn đủ điều kiện thanh toán
- **Thao tác:** Gửi cùng payment request nhiều lần và click nhanh.
- **Kết quả mong đợi:** Chỉ một payment + ledger event + outbox event; tổng tiền không nhân đôi.
- **Minh chứng phải nộp:** concurrency/idempotency test
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

### TC-BP11-03 — Hàng đợi còn sau app restart

- **Ưu tiên / hình thức:** `P0` · `HYBRID`
- **Điều kiện trước:** Một đơn tiền mặt commit thành công
- **Thao tác:** Thanh toán offline, kill app sau COMMIT, mở lại và kiểm tra.
- **Kết quả mong đợi:** Payment và outbox PENDING cùng tồn tại, không mất dữ liệu.
- **Minh chứng phải nộp:** restart/crash simulation log
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

## BP-12

### TC-BP12-01 — Đối soát tiền mặt có ví dụ chuẩn

- **Ưu tiên / hình thức:** `P0` · `AUTO`
- **Điều kiện trước:** Ca mới mở với tiền đầu ca 200.000đ
- **Thao tác:** Ghi CASH SALE 90.000, CASH OUT 30.000, CASH REFUND 10.000, CASH IN 20.000, chốt ca.
- **Kết quả mong đợi:** Tiền kỳ vọng 270.000đ, ghi nhận đầy đủ từng sự kiện, không tự điều chỉnh.
- **Minh chứng phải nộp:** shift reconciliation unit test
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

### TC-BP12-02 — Phát hiện chênh lệch cuối ca

- **Ưu tiên / hình thức:** `P0` · `HYBRID`
- **Điều kiện trước:** Ca mẫu có expected cash 270.000đ
- **Thao tác:** Nhập tiền đếm thực tế 260.000đ và ghi chú.
- **Kết quả mong đợi:** Hiển thị chênh lệch -10.000đ; không sửa giao dịch lịch sử.
- **Minh chứng phải nộp:** screenshot + DB checks
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

### TC-BP12-03 — Chuyển khoản không cộng vào két tiền mặt

- **Ưu tiên / hình thức:** `P0` · `AUTO`
- **Điều kiện trước:** Ca có thu chuyển khoản được xác nhận
- **Thao tác:** Ghi chuyển khoản 80.000đ, xem tổng tiền mặt kỳ vọng.
- **Kết quả mong đợi:** Tiền mặt kỳ vọng không tăng; báo cáo chuyển khoản tách biệt.
- **Minh chứng phải nộp:** shift calculations test
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

## BP-13

### TC-BP13-01 — Role STAFF không có quyền ADMIN

- **Ưu tiên / hình thức:** `P0` · `AUTO`
- **Điều kiện trước:** Có Staff/Admin test accounts
- **Thao tác:** Đăng nhập Staff, thử sửa giá/quản trị nhân viên/xem cấu hình nhạy cảm.
- **Kết quả mong đợi:** Bị từ chối ở Rust service/API, không chỉ ẩn button.
- **Minh chứng phải nộp:** RBAC integration test
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

### TC-BP13-02 — Khóa phiên/mã PIN

- **Ưu tiên / hình thức:** `P0` · `HYBRID`
- **Điều kiện trước:** Có chính sách PIN
- **Thao tác:** Nhập PIN sai liên tiếp; khóa phiên, mở lại app; kiểm tra truy cập.
- **Kết quả mong đợi:** Chặn brute-force theo chính sách và không cho thao tác nhạy cảm khi chưa xác thực.
- **Minh chứng phải nộp:** auth tests + screenshots
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

### TC-BP13-03 — Webview không có SQL tùy ý

- **Ưu tiên / hình thức:** `P0` · `REVIEW`
- **Điều kiện trước:** Tauri commands/capabilities đã khai báo
- **Thao tác:** Rà soát permissions và thử gọi command chưa được cấp.
- **Kết quả mong đợi:** Frontend không thể truy cập bảng tài chính bằng SQL tự do hoặc API debug.
- **Minh chứng phải nộp:** permissions + rejected-command evidence
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

## BP-14

### TC-BP14-01 — In bill 58/80mm theo thiết bị

- **Ưu tiên / hình thức:** `P0` · `MANUAL`
- **Điều kiện trước:** Máy in nhiệt Windows đã kết nối hoặc không có
- **Thao tác:** Chọn máy in, in bill 58mm/80mm tùy hỗ trợ, kiểm tra thông tin đơn.
- **Kết quả mong đợi:** Bill rõ, tổng tiền khớp; không có thiết bị thì UNVERIFIED phần in thực tế.
- **Minh chứng phải nộp:** ảnh bill giấy + driver/device info
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

### TC-BP14-02 — In lại không tạo thanh toán

- **Ưu tiên / hình thức:** `P0` · `HYBRID`
- **Điều kiện trước:** Có đơn PAID hợp lệ
- **Thao tác:** In lại bill nhiều lần; truy vấn payment và ledger.
- **Kết quả mong đợi:** Số sự kiện và doanh thu không tăng sau mỗi lần in lại.
- **Minh chứng phải nộp:** payment/ledger query log
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

### TC-BP14-03 — Máy in offline không mất đơn

- **Ưu tiên / hình thức:** `P0` · `HYBRID`
- **Điều kiện trước:** Máy in có thể tắt/mất kết nối
- **Thao tác:** Ngắt máy in và yêu cầu in bill của đơn đã lưu.
- **Kết quả mong đợi:** Hiện lỗi in, cho in lại; đơn và thanh toán vẫn nguyên vẹn.
- **Minh chứng phải nộp:** screenshot lỗi + DB checks
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

## BP-15

### TC-BP15-01 — Crash trước/sau COMMIT

- **Ưu tiên / hình thức:** `P0` · `AUTO`
- **Điều kiện trước:** Có công cụ failpoint trên DB TEST
- **Thao tác:** Giết process tại các điểm trước và sau COMMIT, restart, truy vấn DB.
- **Kết quả mong đợi:** Không xuất hiện partial payment; committed event vẫn hiện và được đồng bộ sau này.
- **Minh chứng phải nộp:** fault-injection logs
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

### TC-BP15-02 — Disk full / write error

- **Ưu tiên / hình thức:** `P0` · `AUTO`
- **Điều kiện trước:** Test fixture mô phỏng lỗi I/O hoặc môi trường disposable
- **Thao tác:** Ép SQLite trả SQLITE_FULL/IOERR trong lúc ghi payment.
- **Kết quả mong đợi:** Ứng dụng KHÔNG báo thanh toán thành công; không ghi PAID lẻ.
- **Minh chứng phải nộp:** error injection tests
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

### TC-BP15-03 — Kiểm tra lỗi database/outbox

- **Ưu tiên / hình thức:** `P0` · `AUTO`
- **Điều kiện trước:** DB test giả lập hỏng hoặc trùng sự kiện
- **Thao tác:** Chạy integrity diagnostics; tạo duplicate key trong giao dịch thử.
- **Kết quả mong đợi:** Lỗi được phát hiện/cảnh báo; không được âm thầm sửa hoặc xóa ledger.
- **Minh chứng phải nộp:** integrity test report
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

