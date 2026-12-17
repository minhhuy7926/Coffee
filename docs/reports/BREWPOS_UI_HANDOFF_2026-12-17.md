# BrewPOS — tiếp tục phần Antigravity ngày 17/12/2026

Phạm vi mã cục bộ trên nhánh `fix/pos-lock-loyalty-pdf`, dữ liệu thử. Ứng dụng đang cài trên máy và GitHub Release chưa được thay bằng bản ứng viên này.

## Đã kiểm chứng

- Nút hiện mật khẩu tại quầy còn một biểu tượng nhờ ẩn nút WebView mặc định. Tên nút tạo chủ quán là “Tạo tài khoản chủ quán”.
- Màn chi phí bỏ lối vào tài sản nhiều kỳ, giữ dữ liệu lịch sử. Kho và sổ chi phí mới mở trống. Các dòng mẫu cũ hiện trong mục dọn dữ liệu ở Cài đặt để xem trước và xác nhận. Dòng đã sửa được giữ lại, khi dữ liệu SQLite thay đổi trong lúc xem trước thì thao tác dọn bị từ chối.
- Món ngừng bán còn hiện mờ và khóa chọn. Trạng thái có thể cập nhật sau khi Admin lưu. Món bán chạy dựa trên số lượng đã thanh toán trong ngày.
- Kết ca mở màn kiểm đếm, có ghi chú bàn giao và số chênh lệch. Nút Kết ca nằm cạnh Đăng xuất của nhân viên.
- Mã đơn mới hiển thị OR001 theo ngày Việt Nam, số được cấp khi tạo đơn. Tem và hóa đơn hiển thị ngày + mã. Danh sách Admin Cloud đọc mã này từ snapshot của đơn mới, cho tìm theo mã hiển thị; đơn cũ còn dùng mã nội bộ. Bộ lọc và sắp xếp của Cloud giữ theo ngày thanh toán. ID đơn và tham chiếu QR nội bộ tiếp tục là duy nhất.
- Hàng đợi tem tự nhận sau khi thanh toán đã xác nhận. Khi chưa chọn máy in, đầu ra mặc định là PDF tại Documents/BrewPOS/TemLy; bấm lưu hoặc in lại tem cũng dùng PDF. Đã sửa Edge headless trả về trước khi ghi xong tệp; trình xuất giờ đợi PDF hoàn chỉnh. Test thanh toán thật qua Rust trên SQLite thử tạo 3 tem cho 3 ly, xuất đúng 3 PDF và gửi lại không tạo thêm. Trạng thái in không rõ sau ngắt quãng vẫn được giữ để tránh in trùng.
- Admin POS cộng 80 điểm trên Worker/D1 thử, quầy kéo số dư 80, đổi 60 điểm cho đơn 0 ₫, sau chốt còn 20. D1 có một ADJUST +80, một REDEEM −60, một đơn PAID 0 ₫ và không có dòng tiền.

## Bằng chứng

- POS TypeScript và lint đạt 0 lỗi. Test React POS 127/127 PASS. Có cảnh báo React act, Canvas jsdom và ảnh rỗng trong test.
- Rust 89/89 PASS trên SQLite thử từ lượt trước; test bổ sung tạo PDF tem thật bằng Edge 1/1 PASS. Test thanh toán → 3 PDF → phát lại không nhân đôi 1/1 PASS. `cargo fmt --check` PASS.
- Admin Web build PASS, test 53/53 PASS từ lượt trước; test màn danh sách đơn với OR001 1/1 PASS, TypeScript PASS.
- Cloud API typecheck PASS. Test đồng bộ ca Worker/D1 local 1/1 PASS, loyalty Worker/D1 local 1/1 PASS từ lượt trước. Test đơn 0 ₫ gồm API tìm OR001 và chi tiết theo mã hiển thị 1/1 PASS trên D1 thử. Lượt đầu bị EPERM do sandbox chặn thư mục tạm Wrangler; chạy lại với quyền ghi thư mục tạm đạt.
- E2E Admin cộng điểm → POS kéo và dùng → D1 **39/39 PASS** trên dữ liệu thử, bằng chính lớp dịch vụ Rust, Worker và D1 local. Lượt đầu 38/39 do phép đếm audit của khách cũ tính lẫn khách thử mới; sau khi giới hạn theo customer_id, 39/39.
- Ảnh preview POS và ca ở 1280×720, 1366×768, 1920×1080, 2560×1440 đã rà tại máy. Preview dùng dữ liệu giả.
- Build Windows ứng viên NSIS PASS sau test E2E. SHA-256 NSIS cuối: `00b44d74a6375fe7fe9881bbabf59d1e4c2a55c12e6eecda30718377f31fd5ec`.

## Chưa kiểm chứng

- Chưa có máy in thật; demo dùng PDF. Test đã xác nhận Rust thanh toán → hàng đợi → 3 PDF thật trong thư mục thử. Chưa kiểm chứng thao tác từ màn hình app cài thật; Spooler chỉ cần thử khi quán có máy in.
- Luồng Admin cộng điểm → POS dùng điểm đạt trên SQLite/Worker/D1 thử, chưa kiểm chứng bằng bản app đã cài hoặc dữ liệu cửa hàng.
- Bản cài ứng viên chưa cài đè. Shortcut BrewPOS của tài khoản hiện tại trỏ tới `C:\Users\CodexSandboxOffline\AppData\Local\BrewPOS\brewpos-terminal.exe`, không trùng tài khoản Windows hiện tại và tệp đích không truy cập được trong phiên này. Chạy installer currentUser ở đây có nguy cơ cài vào tài khoản sandbox thay vì bản người dùng. Không có tiến trình BrewPOS khi kiểm tra; tôi không đóng app. Các thay đổi chưa được push hay deploy.
- Cloud API và Admin Web mới chưa deploy; iPhone đang cài vẫn dùng phiên bản cũ tới khi qua cổng duyệt và build lại trên Mac.
