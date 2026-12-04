# Phase 4 — Admin quản lý

**Phạm vi:** BP-21 đến BP-26. **Gate:** Báo cáo tính từ ledger, phân quyền Admin/Staff đúng, dữ liệu chưa đồng bộ có cảnh báo, báo cáo xuất ra khớp.

Các ca kiểm thử dưới đây là **kịch bản chưa chạy**. Mỗi bước phải chỉ chạy các TC thuộc phạm vi được cấp quyền.

## BP-21

### TC-BP21-01 — Admin đăng nhập/đăng xuất

- **Ưu tiên / hình thức:** `P0` · `AUTO`
- **Điều kiện trước:** Cloud auth dev sẵn sàng
- **Thao tác:** Login đúng/sai; logout; reload trang.
- **Kết quả mong đợi:** Đúng đăng nhập được; sai bị chặn; logout xóa quyền truy cập.
- **Minh chứng phải nộp:** e2e auth test
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

### TC-BP21-02 — Staff không truy cập Admin API

- **Ưu tiên / hình thức:** `P0` · `AUTO`
- **Điều kiện trước:** Có token STAFF
- **Thao tác:** Thử truy cập trực tiếp Admin URL và API bằng token Staff.
- **Kết quả mong đợi:** Trang không hiển thị dữ liệu; API trả 403.
- **Minh chứng phải nộp:** HTTP and browser evidence
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

### TC-BP21-03 — Admin responsive trên mobile

- **Ưu tiên / hình thức:** `P1` · `MANUAL`
- **Điều kiện trước:** Môi trường UI test với viewport mobile
- **Thao tác:** Chạy 375x812 và 390x844; dùng menu, bảng, bộ lọc.
- **Kết quả mong đợi:** Không bị che nút, không cuộn ngang bất thường, dữ liệu đọc được.
- **Minh chứng phải nộp:** screenshots 2 viewports
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

## BP-22

### TC-BP22-01 — CRUD menu D1 và phiên bản

- **Ưu tiên / hình thức:** `P0` · `AUTO`
- **Điều kiện trước:** Có Admin account + API test
- **Thao tác:** Thêm món, đổi giá, ẩn món, đọc revision trong D1.
- **Kết quả mong đợi:** Chỉ Admin ghi được; revision tăng chính xác; UI thể hiện trạng thái mới.
- **Minh chứng phải nộp:** API test + D1 revision query
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

### TC-BP22-02 — POS nhận menu mới

- **Ưu tiên / hình thức:** `P0` · `HYBRID`
- **Điều kiện trước:** POS đã sync rev1
- **Thao tác:** Admin sửa món; POS bấm/đợi sync; kiểm tra danh sách.
- **Kết quả mong đợi:** Món/giá cập nhật sau sync theo chính sách; offline POS không bị treo.
- **Minh chứng phải nộp:** UI before/after + sync logs
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

### TC-BP22-03 — Đơn cũ không bị viết lại

- **Ưu tiên / hình thức:** `P0` · `AUTO`
- **Điều kiện trước:** Có đơn PAID ở rev1
- **Thao tác:** Admin đổi giá ở rev2, xem chi tiết đơn cũ và thống kê.
- **Kết quả mong đợi:** Giá đơn đã trả và tổng doanh thu lịch sử không đổi.
- **Minh chứng phải nộp:** ledger and order snapshots
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

## BP-23

### TC-BP23-01 — Dashboard đối soát ledger

- **Ưu tiên / hình thức:** `P0` · `AUTO`
- **Điều kiện trước:** Có fixture cash 90.000, refund 10.000, transfer confirmed 40.000
- **Thao tác:** Tính báo cáo tổng theo định nghĩa đã chốt; đối chiếu D1 ledger.
- **Kết quả mong đợi:** Net sales, refund, cash, transfer và số đơn khớp fixture, không đếm trùng.
- **Minh chứng phải nộp:** query/expected totals fixture
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

### TC-BP23-02 — Ranh giới ngày giờ Việt Nam

- **Ưu tiên / hình thức:** `P0` · `AUTO`
- **Điều kiện trước:** Fixture UTC tại 23:59 và 00:01 Asia/Ho_Chi_Minh
- **Thao tác:** Lọc doanh thu hôm nay/tuần/tháng qua ranh giới ngày.
- **Kết quả mong đợi:** Ngày giao dịch được nhóm theo Asia/Ho_Chi_Minh, không nhầm UTC.
- **Minh chứng phải nộp:** timezone boundary tests
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

### TC-BP23-03 — Cảnh báo số liệu chưa đồng bộ

- **Ưu tiên / hình thức:** `P0` · `MANUAL`
- **Điều kiện trước:** POS có các sự kiện chưa ACK
- **Thao tác:** Mở Dashboard, xem last-sync timestamp và cảnh báo.
- **Kết quả mong đợi:** Không khẳng định doanh thu đầy đủ khi có backlog; thông tin độ trễ hiện rõ.
- **Minh chứng phải nộp:** dashboard screenshot
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

## BP-24

### TC-BP24-01 — Tìm đơn và lọc ngày/trạng thái

- **Ưu tiên / hình thức:** `P1` · `AUTO`
- **Điều kiện trước:** D1 có fixture nhiều đơn
- **Thao tác:** Tìm ID; chọn khoảng ngày; lọc PAID/CANCELLED.
- **Kết quả mong đợi:** Chỉ trả đúng đơn; không lẫn dữ liệu ngoài phạm vi.
- **Minh chứng phải nộp:** API/e2e tests
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

### TC-BP24-02 — Pagination và số lượng lớn

- **Ưu tiên / hình thức:** `P1` · `AUTO`
- **Điều kiện trước:** Có >100 đơn fixture
- **Thao tác:** Chuyển trang, sort, tìm kiếm sau phân trang.
- **Kết quả mong đợi:** Không thiếu/lặp bản ghi giữa các trang; hiệu suất chấp nhận được.
- **Minh chứng phải nộp:** pagination integration tests
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

### TC-BP24-03 — Chi tiết khớp snapshot POS

- **Ưu tiên / hình thức:** `P0` · `HYBRID`
- **Điều kiện trước:** Một đơn có size/topping, discount, payment
- **Thao tác:** Mở chi tiết đơn và so sánh số tiền/tùy chọn với bản local.
- **Kết quả mong đợi:** Từng item, snapshot giá, tổng tiền và thanh toán khớp.
- **Minh chứng phải nộp:** POS and Admin side-by-side screenshots
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

## BP-25

### TC-BP25-01 — Staff bị chặn refund

- **Ưu tiên / hình thức:** `P0` · `AUTO`
- **Điều kiện trước:** Có token Staff và đơn PAID
- **Thao tác:** Gọi refund endpoint bằng Staff, kể cả gửi request thủ công.
- **Kết quả mong đợi:** HTTP 403; ledger không thay đổi.
- **Minh chứng phải nộp:** auth test + DB assertions
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

### TC-BP25-02 — Hoàn tiền chỉ thêm event mới

- **Ưu tiên / hình thức:** `P0` · `AUTO`
- **Điều kiện trước:** Đơn đã thanh toán và quyền Admin
- **Thao tác:** Hoàn một phần; xem ledger order; tính tiền đã hoàn.
- **Kết quả mong đợi:** Giữ payment gốc, thêm event refund có reference; net sales giảm đúng.
- **Minh chứng phải nộp:** ledger snapshot + sum
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

### TC-BP25-03 — Lặp refund không hoàn quá số tiền

- **Ưu tiên / hình thức:** `P0` · `AUTO`
- **Điều kiện trước:** Một payment đã refund một phần
- **Thao tác:** Retry cùng refund id; thử hoàn vượt phần chưa hoàn.
- **Kết quả mong đợi:** Duplicate không tạo refund mới; vượt mức bị từ chối; audit ghi đủ.
- **Minh chứng phải nộp:** idempotency + over-refund tests
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

## BP-26

### TC-BP26-01 — CSV tổng tiền khớp ledger

- **Ưu tiên / hình thức:** `P0` · `AUTO`
- **Điều kiện trước:** Có fixture ngày/ca/method
- **Thao tác:** Xuất CSV; mở, tổng hợp số tiền và đối chiếu ledger.
- **Kết quả mong đợi:** Giá trị tổng, số đơn, ngày lọc trùng khớp D1.
- **Minh chứng phải nộp:** export validation output
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

### TC-BP26-02 — PDF hiển thị đúng tiếng Việt/VND

- **Ưu tiên / hình thức:** `P1` · `MANUAL`
- **Điều kiện trước:** Fixture có tên món dấu tiếng Việt
- **Thao tác:** Xuất PDF, mở xem và kiểm tra font, tổng, ngày giờ.
- **Kết quả mong đợi:** Không lỗi dấu, không đè chữ; tổng đúng.
- **Minh chứng phải nộp:** ảnh/PDF mẫu
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

### TC-BP26-03 — CSV không thực thi công thức

- **Ưu tiên / hình thức:** `P0` · `AUTO`
- **Điều kiện trước:** Fixture tên món bắt đầu =, +, -, @
- **Thao tác:** Xuất CSV, mở bằng Excel/LibreOffice ở môi trường thử nghiệm.
- **Kết quả mong đợi:** Giá trị nguy hiểm được escape hợp lệ, không được tự thực thi công thức.
- **Minh chứng phải nộp:** security export test
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

