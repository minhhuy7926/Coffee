# Phase 1 — Giao diện POS bằng dữ liệu DEMO

**Phạm vi:** BP-03 đến BP-07. **Gate:** Toàn bộ kịch bản UI phải thể hiện DEMO, phép tính tiền nguyên VND đúng và không phát sinh giao dịch tài chính thật.

Các ca kiểm thử dưới đây là **kịch bản chưa chạy**. Mỗi bước phải chỉ chạy các TC thuộc phạm vi được cấp quyền.

## BP-03

### TC-BP03-01 — Typography tiếng Việt và trạng thái tương tác

- **Ưu tiên / hình thức:** `P1` · `MANUAL`
- **Điều kiện trước:** Design system demo mở được
- **Thao tác:** Kiểm tra dấu tiếng Việt, kích thước số tiền, focus bàn phím, disabled/hover, error state.
- **Kết quả mong đợi:** Không lỗi font, focus nhìn rõ, nút có phản hồi dễ hiểu.
- **Minh chứng phải nộp:** ảnh UI và checklist accessibility
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

### TC-BP03-02 — Màu và khả năng đọc

- **Ưu tiên / hình thức:** `P1` · `REVIEW`
- **Điều kiện trước:** Theme tokens đã có
- **Thao tác:** Kiểm tra contrast nút/chữ/trạng thái và chức năng không phụ thuộc màu duy nhất.
- **Kết quả mong đợi:** Text đọc được trên nền; lỗi/success có nhãn ngoài màu.
- **Minh chứng phải nộp:** ảnh + contrast audit
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

### TC-BP03-03 — Không hardcode theme rời rạc

- **Ưu tiên / hình thức:** `P1` · `REVIEW`
- **Điều kiện trước:** Components UI đã tạo
- **Thao tác:** Kiểm tra component dùng tokens và biến thể nhất quán.
- **Kết quả mong đợi:** Các component cơ bản dùng chung tokens; không xuất hiện nhiều style trùng lặp.
- **Minh chứng phải nộp:** file component + design tokens
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

## BP-04

### TC-BP04-01 — Bố cục ba cột 1366x768

- **Ưu tiên / hình thức:** `P0` · `MANUAL`
- **Điều kiện trước:** POS shell demo chạy
- **Thao tác:** Mở ở 1366x768 và zoom/DPI 100%, 125%; rà soát thanh menu và panel đơn.
- **Kết quả mong đợi:** Không chồng chữ; thanh toán/tìm kiếm vẫn truy cập được.
- **Minh chứng phải nộp:** screenshots mỗi độ phân giải
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

### TC-BP04-02 — Thu nhỏ, cuộn và chuyển tab

- **Ưu tiên / hình thức:** `P1` · `MANUAL`
- **Điều kiện trước:** POS shell demo chạy
- **Thao tác:** Thu nhỏ cửa sổ; cuộn danh mục/menu/giỏ; điều hướng bàn phím qua controls.
- **Kết quả mong đợi:** Không mất chức năng; không có cuộn ngang bất thường hoặc nút bị cắt.
- **Minh chứng phải nộp:** ảnh và video/notes thao tác
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

### TC-BP04-03 — Trạng thái DEMO hiển thị rõ

- **Ưu tiên / hình thức:** `P0` · `MANUAL`
- **Điều kiện trước:** Demo seed đang hiển thị
- **Thao tác:** Kiểm tra header, checkout và mô tả trạng thái dữ liệu.
- **Kết quả mong đợi:** Người dùng phân biệt rõ bản demo và giao dịch thật.
- **Minh chứng phải nộp:** screenshot thể hiện nhãn DEMO
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

## BP-05

### TC-BP05-01 — Tìm kiếm tiếng Việt

- **Ưu tiên / hình thức:** `P1` · `AUTO`
- **Điều kiện trước:** Có menu demo chứa dấu và không dấu
- **Thao tác:** Tìm theo tên đầy đủ, một phần, có dấu/không dấu (nếu yêu cầu đã chốt), xóa từ khóa.
- **Kết quả mong đợi:** Bộ lọc hoạt động theo đặc tả; danh sách trở lại đầy đủ khi xóa.
- **Minh chứng phải nộp:** UI test + screenshot
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

### TC-BP05-02 — Lọc danh mục và trạng thái hết hàng

- **Ưu tiên / hình thức:** `P0` · `AUTO`
- **Điều kiện trước:** Menu demo có nhiều danh mục, món sold-out
- **Thao tác:** Chọn danh mục; chuyển danh mục; thử click món hết hàng.
- **Kết quả mong đợi:** Đúng danh sách; món hết hàng không thể vô tình thêm giỏ.
- **Minh chứng phải nộp:** UI test log
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

### TC-BP05-03 — Trạng thái không có kết quả

- **Ưu tiên / hình thức:** `P1` · `MANUAL`
- **Điều kiện trước:** Menu demo chạy
- **Thao tác:** Nhập từ khóa không tồn tại, thử danh mục rỗng.
- **Kết quả mong đợi:** Có trạng thái rỗng rõ ràng, không crash hoặc menu cũ.
- **Minh chứng phải nộp:** screenshot empty-state
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

## BP-06

### TC-BP06-01 — Tổng tiền nguyên VND

- **Ưu tiên / hình thức:** `P0` · `AUTO`
- **Điều kiện trước:** Có món 30.000đ và topping 5.000đ
- **Thao tác:** Thêm 2 ly, mỗi ly một topping 5.000đ; kiểm tra tổng.
- **Kết quả mong đợi:** Tổng 70.000đ (2×(30.000+5.000)), không sai số dấu phẩy động.
- **Minh chứng phải nộp:** unit test với dữ liệu/kết quả kỳ vọng
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

### TC-BP06-02 — Thao tác số lượng, loại món

- **Ưu tiên / hình thức:** `P0` · `AUTO`
- **Điều kiện trước:** Có giỏ nhiều món
- **Thao tác:** Tăng giảm số lượng; giảm đến 0; xóa món; làm rỗng giỏ.
- **Kết quả mong đợi:** Không có số lượng âm; tổng tiền tính lại đúng; không còn item mồ côi.
- **Minh chứng phải nộp:** unit/component test
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

### TC-BP06-03 — Giảm giá/biên không hợp lệ

- **Ưu tiên / hình thức:** `P0` · `AUTO`
- **Điều kiện trước:** Có hàm total/discount
- **Thao tác:** Thử giá âm, số lượng 0/âm, giảm giá vượt tổng, giá trị vượt range.
- **Kết quả mong đợi:** Validation từ chối với lỗi rõ, không tạo số tiền âm/overflow.
- **Minh chứng phải nộp:** boundary test report
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

## BP-07

### TC-BP07-01 — Tiền nhận và tiền thừa DEMO

- **Ưu tiên / hình thức:** `P1` · `AUTO`
- **Điều kiện trước:** Giỏ DEMO trị giá 70.000đ
- **Thao tác:** Nhập khách đưa 100.000đ, kiểm tra tiền thừa.
- **Kết quả mong đợi:** Hiện tiền thừa 30.000đ đúng định dạng VND.
- **Minh chứng phải nộp:** checkout UI test
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

### TC-BP07-02 — Không đủ tiền và input lỗi

- **Ưu tiên / hình thức:** `P0` · `AUTO`
- **Điều kiện trước:** Giỏ DEMO trị giá 70.000đ
- **Thao tác:** Nhập 50.000đ, rỗng, ký tự lạ, số âm.
- **Kết quả mong đợi:** Không cho xác nhận giả; thông báo thiếu tiền/lỗi dữ liệu rõ ràng.
- **Minh chứng phải nộp:** validation tests
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

### TC-BP07-03 — UI không tạo dữ liệu PAID thật

- **Ưu tiên / hình thức:** `P0` · `HYBRID`
- **Điều kiện trước:** Chưa tích hợp SQLite payment service
- **Thao tác:** Click nhiều lần nút xác nhận trên trang demo, kiểm tra storage.
- **Kết quả mong đợi:** Không có receipt, payment/ledger/outbox thật; hiển thị DEMO.
- **Minh chứng phải nộp:** source review + UI test + DB check nếu có
- **Trạng thái kế hoạch:** `NOT_RUN` (chỉ cập nhật kết quả thực thi trong báo cáo từng bước)

