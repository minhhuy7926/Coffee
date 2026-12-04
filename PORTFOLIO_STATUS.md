# BrewPOS — trạng thái bản một quán

Cập nhật: 04/12/2026. Báo cáo này mô tả kết quả đã kiểm, không phải xác nhận phát hành thương mại.

| Hạng mục | Kết quả |
| --- | --- |
| POS React/TypeScript | 78/78 test, typecheck, build đạt; lint 0 lỗi, 2 cảnh báo Fast Refresh |
| Web Admin | 12/12 test, typecheck, build đạt |
| Cloud API | Typecheck đạt; 2 kiểm thử R2 thuần đạt (giữ bản mới nhất, phát hiện khung mã hóa sai); test tích hợp D1/Worker bị chặn vì Wrangler local không khởi động trong môi trường kiểm thử |
| Windows Tauri | Màn đăng nhập Admin/Nhân viên đã được mở trên bản cài trước; bản nguồn GitHub này chưa đóng gói lại |
| R2 | Bucket riêng đã tạo, Standard, không công khai; Worker `brewpos-api-free` đã có binding D1 và R2, triển khai Ready; D1 mới áp dụng đến migration 0010; 0011–0015 còn thiếu, chưa upload/restore thật |

## Đã có trong mã nguồn

Đăng nhập và phân quyền Admin/Nhân viên; mở/đóng ca và đối soát két; đơn chờ, thanh toán tiền mặt SQLite, bàn/mang đi, hóa đơn và hàng đợi tem ly; Web Admin xem đơn, doanh thu, thực đơn, ca và bảng công; đồng bộ D1 và sao lưu cục bộ. Mã sao lưu R2 mã hóa có sẵn nhưng chưa được kiểm chứng trên Cloud thật.

## Điều kiện còn mở trước khi dùng tiền thật

1. Thử thanh toán SePay với giao dịch thật và đối chiếu sao kê, kể cả khi cửa sổ QR đã đóng.
2. Thử máy in bill thật, kịch bản mất kết nối và in lại; tem ly hiện chỉ có hàng đợi và xem trước.
3. Chốt giá bán thật, số dư đầu ca, quyền nhân viên và dữ liệu quán.
4. Sau khi nghiệm thu thay đổi D1, áp dụng migration `0015_r2_backups.sql`, thử sao lưu mã hóa và khôi phục vào tệp SQLite mới. Không xóa bản gốc trước khi khôi phục đạt.
5. Nghiệm thu Windows và ký bộ cài trước khi phân phối cho khách.

Nguyên liệu, ưu đãi và lương hiện là cấu hình nháp; chưa tính lãi ròng hoặc lương thực nhận khi thiếu dữ liệu/quy tắc.

## Ghi chú môi trường kiểm thử

Bản GitHub được tách từ dự án trên D vì công cụ lệnh hiện không ghi được vào thư mục D. Riêng `apps/cloud-api/wrangler.free.jsonc` trên D đã được cập nhật qua File Explorer và đối chiếu SHA-256 khớp bản cấu hình riêng trên C. Các lệnh Vite/Vitest dùng `--configLoader runner` để tránh lỗi quyền tạo tệp tạm trong `node_modules`. Bản đang cài trên máy quán không bị thay đổi bởi bản tách này.
