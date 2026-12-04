# PHOTODATA – Dữ liệu ảnh cho POS quán cà phê

Bộ dữ liệu có **55 món**, thuộc **10 nhóm**, mỗi món một ảnh JPEG 640 × 640 px.

## Cấu trúc
- `images/<nhom>/<ten_mon>.jpg`: ảnh sản phẩm riêng cho từng món.
- `manifest.json`: danh sách món, mã, nhóm, giá (VND), đường dẫn ảnh.
- `menu.csv`: dữ liệu có thể nhập vào bảng tính hoặc công cụ quản trị.
- `preview.jpg`: bảng xem nhanh tất cả ảnh.
- `index.html`: trang xem ảnh offline trong trình duyệt.

## Dùng trong ứng dụng POS
1. Giải nén `photodata.zip` và sao chép thư mục `photodata` vào assets/public của dự án.
2. Đọc `manifest.json` hoặc nhập `menu.csv` vào cơ sở dữ liệu.
3. Kết hợp đường dẫn tương đối trong trường `image` với thư mục `photodata/`.
   Ví dụ: `photodata/images/coffee/den_da.jpg`.
4. Giá là số nguyên VNĐ (không nhân 1.000 thêm lần nữa).
5. Các món tên bị che mờ trong danh sách gốc đã được bỏ qua.

**Lưu ý:** Ảnh do AI tạo để minh họa sản phẩm, không phải ảnh chụp món thực tế của quán. 4 ảnh cà phê là ảnh nguồn lớn; các ảnh khác được tách từ bảng ảnh nguồn tổng hợp nên độ chi tiết gốc có giới hạn, phù hợp hơn với thumbnail POS so với in menu cỡ lớn. Món `Kem mix vị (2 vị tự chọn)` cần chọn 2 vị khi order; `Coco matcha` được minh họa bằng matcha nước cốt dừa.
