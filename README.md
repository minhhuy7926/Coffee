# BrewPOS

Ứng dụng bán hàng và quản lý cho **một quán cà phê**. Máy thu ngân chạy trên Windows, lưu dữ liệu giao dịch vào SQLite để tiếp tục bán khi mất mạng. Web Admin dùng để xem hoạt động và quản lý từ xa khi dịch vụ Cloudflare được cấu hình.

## Giao diện

**Bán hàng tại quầy (dữ liệu minh họa)**

![Giao diện POS minh họa](screenshots/pos-demo.png)

**Nhân viên kiểm tra két và mở ca**

![Mở ca làm việc](screenshots/open-shift.png)

**Web Admin quản lý hoạt động quán (dữ liệu mẫu)**

![Web Admin với dữ liệu mẫu](screenshots/admin-demo.png)

## Chức năng

- Đăng nhập riêng cho **Quản trị viên** và **Nhân viên**, kiểm tra quyền ở lớp Rust.
- Mở ca bằng số tiền két thực đếm, người trực và khung giờ; bàn giao, đóng ca và đối soát chênh lệch.
- Tìm món, chọn size/topping, lưu đơn chờ, chọn bàn hoặc mang đi, thanh toán tiền mặt và lưu sổ giao dịch cục bộ.
- Thanh toán QR có tích hợp SePay trong mã nguồn; kết quả chỉ được ghi nhận theo trạng thái đã xác thực.
- Hàng đợi hóa đơn và xem trước tem ly 50 × 30 mm; lỗi in không làm mất đơn.
- Web Admin: tổng quan doanh thu, đơn hàng, thực đơn, ca làm và bảng công; cấu hình nháp nguyên liệu, ưu đãi và đơn giá lương.
- Đồng bộ đơn/ca qua Cloudflare Workers + D1; sao lưu SQLite cục bộ và tùy chọn bản mã hóa trên R2.

**Phạm vi:** một cửa hàng. Đây chưa phải sản phẩm SaaS nhiều khách hàng. Công thức giá vốn, lợi nhuận thực tế, ưu đãi và lương chỉ hiển thị khi dữ liệu và quy tắc tương ứng đã được cấu hình, kiểm chứng.

## Trạng thái kiểm chứng

Ngày 04/12/2026, bản nguồn này đạt **78/78 kiểm thử POS** và **12/12 kiểm thử Admin Web**; typecheck và build hai giao diện đạt. Cloud API typecheck đạt, còn bộ kiểm thử tích hợp D1/Worker chưa chạy trọn trên môi trường này. Chi tiết và giới hạn: [PORTFOLIO_STATUS.md](PORTFOLIO_STATUS.md).

Worker Cloudflare production và Web Admin đã triển khai; D1 đã có migration quản lý bàn và sao lưu R2. API bàn hoạt động nhưng thao tác tạo bàn bằng tài khoản Admin trên production chưa được kiểm chứng. Có một bản ghi sao lưu trên D1, còn cần đối chiếu tệp R2 và thử khôi phục. [Quy trình kết nối R2](docs/R2_SETUP_ONE_SHOP.md). Giao dịch SePay tiền thật, máy in bill và tem thật vẫn cần nghiệm thu trước khi quán dùng chính thức.

## Công nghệ

- **POS:** Tauri 2, Rust, React, TypeScript, SQLite.
- **Web Admin:** React, TypeScript, Vite.
- **Cloud:** Cloudflare Workers, D1; R2 là tùy chọn cho sao lưu mã hóa.
- **Thiết kế:** bộ token chung trong [design-system](design-system/).

## Chạy bản nguồn

Cần Node.js 22+, npm và Rust/MSVC khi chạy ứng dụng Tauri trên Windows.

~~~powershell
npm --prefix apps/pos-desktop ci
npm --prefix apps/admin-web ci
npm --prefix apps/cloud-api ci
npm --prefix apps/pos-desktop run test
npm --prefix apps/admin-web run test
npm --prefix apps/pos-desktop run tauri:dev
~~~

Để chạy Cloud API tại máy phát triển, xem [docs/SETUP_GUIDE.md](docs/SETUP_GUIDE.md). Mẫu cấu hình triển khai một quán nằm tại [wrangler.production.example.jsonc](apps/cloud-api/wrangler.production.example.jsonc). Không dùng dữ liệu thật hoặc thông tin bí mật trong repo công khai.

## An toàn dữ liệu

Repo không chứa SQLite của quán, token SePay/Cloudflare, mật khẩu hay bộ cài đã ký. Các tệp `.env`, `.dev.vars`, cấu hình Cloudflare riêng và thư mục sao lưu bị loại khỏi Git. Ảnh trên là dữ liệu minh họa.

Tài liệu kiến trúc: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). Quy trình nghiệm thu trước khi dùng tiền thật: [docs/OPERATIONS_BP32.md](docs/OPERATIONS_BP32.md).
