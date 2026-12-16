# BrewPOS — trạng thái bản một quán

Cập nhật ngày 17/12/2026. Tệp này ghi lại kết quả đã kiểm. Nó **không** xác nhận phần mềm sẵn sàng phát hành thương mại hay bán thật.

## Kết quả kiểm thử tự động (chạy trên Windows, 17/12/2026)

| Phần | Kết quả |
| --- | --- |
| POS React/TypeScript | 121/121 test Vitest (30 tệp) đạt; lint 0 lỗi (2 cảnh báo Fast Refresh), typecheck và build đạt |
| POS Rust/SQLite | 87/87 test đạt; 3 test E2E cần Worker thật được bỏ qua mặc định. `cargo fmt --check` và `clippy --all-targets -D warnings` đạt. Build bộ cài NSIS chưa ký đạt. |
| Web Admin / app iPhone | 53/53 test Vitest (9 tệp) đạt, typecheck đạt |
| Cloud API (Worker/D1 cục bộ) | 30/31 đạt. Test đăng nhập Admin hỏng khi chạy cả bộ (Wrangler chập chờn lúc máy tải nặng); chạy riêng tệp đó thì 2/2 đạt. |

**Web Admin:** mã hiện tại là bản bên Mac (nhánh `mac/admin-web-sync`) đã gộp vào dự án Windows ngày 17/12. Bên Mac báo 53/53 test đạt và đã cài bản Debug có ký lên iPhone thật.

## Đã triển khai trên Cloudflare

Các bước dưới đây chỉ làm sau khi chủ dự án duyệt.

| Hạng mục | Trạng thái |
| --- | --- |
| Đăng nhập Admin bằng tên và mật khẩu (migration 0016) | Đã triển khai sau khi chủ dự án duyệt BP-17 |
| Tích điểm (0017) và đơn 0 ₫ (0018) | Đã áp lên D1 |
| API duyệt ca từ xa (0019) | Đã áp lên D1 và triển khai Worker; `/health` trả 200, route mới trả 401 khi chưa đăng nhập |
| Thực đơn thật | Đã đẩy lên D1 để app iPhone hiển thị |

**Chưa triển khai:** bản Web Admin mới nhất (giao diện iPhone và nút Duyệt ca). Chưa gọi thử API duyệt ca bằng phiên Admin thật.

## Đã có trong mã nguồn

**Máy quầy**

- Đăng nhập và phân quyền Admin / Nhân viên.
- Mở ca, đóng ca có đếm mệnh giá, bàn giao và đối soát két.
- Bán hàng:
  - đơn chờ;
  - topping theo số phần;
  - một nút Thanh toán chung, không tách tại quán / mang đi;
  - thanh toán tiền mặt và QR SePay.
- Tích điểm theo số điện thoại; đơn 0 ₫.
- Hóa đơn PDF khi chưa có máy in; biên bản ca A4.
- Trang quản trị trên máy quầy; sao lưu SQLite; khởi động cùng Windows.

**Web Admin và app iPhone**

- Đăng nhập Cloud.
- Tổng quan doanh thu, đơn hàng, ca làm và duyệt ca, thực đơn, khách tích điểm, chi phí, đồng bộ.

**Cloud**

- Đồng bộ D1 có chống trùng.
- Sao lưu R2 mã hóa (tùy chọn).

**Cấu hình nháp:** nguyên liệu, ưu đãi và lương. Hệ thống chưa tính lãi ròng hay lương thực nhận khi thiếu dữ liệu hoặc quy tắc.

## Điều kiện còn mở trước khi dùng tiền thật

1. **SePay:** thử thanh toán bằng giao dịch thật và đối chiếu sao kê, kể cả trường hợp cửa sổ QR đã đóng.
2. **Máy in:** thử máy in bill và tem ly thật, kịch bản mất kết nối và in lại.
3. **Duyệt ca trên iPhone thật:** bấm Duyệt khi có ca chờ duyệt. Lần chụp ngày 17/12 không có ca nào chờ duyệt.
4. **Máy quầy nhận trạng thái duyệt:** máy quầy chưa kéo trạng thái duyệt từ Cloud về. Nút Duyệt trên máy quầy vẫn lưu riêng trên máy.
5. **Sao lưu R2:** thử sao lưu mã hóa lên R2 rồi khôi phục vào một tệp SQLite mới.
6. **Bộ cài Windows:** nghiệm thu trên Windows, ký bộ cài, rồi chạy thử tại quán (BP-32).

Tiến độ từng bước BP xem tại [docs/PROGRESS.md](docs/PROGRESS.md). Bộ 169 test case nằm ở `docs/report/BrewPOS_TestCases_v1.0.xlsx`: 145 Pass, 24 chưa chạy vì cần thiết bị thật hoặc chạy thử tại quán.
