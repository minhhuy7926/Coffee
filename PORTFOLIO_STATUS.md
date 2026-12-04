# BrewPOS — trạng thái bản một quán

Cập nhật: 04/12/2026. Báo cáo này mô tả kết quả đã kiểm, không phải xác nhận phát hành thương mại.

| Hạng mục | Kết quả |
| --- | --- |
| POS React/TypeScript | 78/78 test, typecheck, build đạt; lint 0 lỗi, 2 cảnh báo Fast Refresh |
| Web Admin | 12/12 test, typecheck, build đạt |
| Cloud API | Typecheck đạt; migration 0011–0015 đã áp dụng trên D1 production. Worker `brewpos-api-free` đã triển khai bản mới; `/health` trả 200, API bàn trả 401 khi chưa đăng nhập thay vì 404. Test tích hợp Worker cục bộ bị chặn bởi quyền sandbox của Wrangler. |
| Windows Tauri | Mã nguồn đã sửa cảnh báo thực đơn sai khi chưa có phiên bản Cloud và kiểm thử Rust liên quan đạt. Bản BrewPOS đang chạy chưa được đóng gói/cài lại nên chưa nhận sửa lỗi này. |
| Bàn/mang đi | Web Admin production đã có nút Thêm bàn; D1 có bảng `dining_tables` (hiện 0 bàn). Kiểm thử biểu mẫu và xử lý tạo/sửa bàn cục bộ đạt; thao tác tạo bàn bằng tài khoản Admin trên production chưa được kiểm chứng. |
| R2 | Bucket riêng đã tạo và Worker có binding R2; D1 đã có migration 0015 và một bản ghi sao lưu. Chưa đối chiếu tệp mã hóa trên R2 và chưa thử khôi phục thật. |

## Đã có trong mã nguồn

Đăng nhập và phân quyền Admin/Nhân viên; mở/đóng ca và đối soát két; đơn chờ, thanh toán tiền mặt SQLite, bàn/mang đi, hóa đơn và hàng đợi tem ly; Web Admin xem đơn, doanh thu, thực đơn, ca và bảng công; đồng bộ D1 và sao lưu cục bộ. Mã sao lưu R2 mã hóa có sẵn nhưng chưa được kiểm chứng trên Cloud thật.

## Điều kiện còn mở trước khi dùng tiền thật

1. Thử thanh toán SePay với giao dịch thật và đối chiếu sao kê, kể cả khi cửa sổ QR đã đóng.
2. Thử máy in bill thật, kịch bản mất kết nối và in lại; tem ly hiện chỉ có hàng đợi và xem trước.
3. Chốt giá bán thật, số dư đầu ca, quyền nhân viên và dữ liệu quán.
4. Thử sao lưu mã hóa R2 và khôi phục vào tệp SQLite mới; đối chiếu dữ liệu trước khi dùng làm bản sao lưu chính.
5. Nghiệm thu Windows và ký bộ cài trước khi phân phối cho khách.

Nguyên liệu, ưu đãi và lương hiện là cấu hình nháp; chưa tính lãi ròng hoặc lương thực nhận khi thiếu dữ liệu/quy tắc.

## Ghi chú môi trường kiểm thử

Bản GitHub được tách từ dự án trên D vì công cụ lệnh hiện không ghi được vào thư mục D. Các lệnh Vite/Vitest dùng `--configLoader runner` để tránh lỗi quyền tạo tệp tạm trong `node_modules`. Bản Cloud đã cập nhật độc lập với bản BrewPOS cài trên Windows; cần đóng gói lại ứng dụng để nhận sửa lỗi thực đơn.
