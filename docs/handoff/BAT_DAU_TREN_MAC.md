# BrewPOS Admin · Bàn giao cho Codex trên Mac
Ngày 16/12/2026. Mở thư mục chứa tệp này làm project trong Codex. Gói là ảnh chụp mã nguồn iOS/Admin tại Windows, có thể phát triển độc lập. Việc gửi USB/AirDrop và mở Xcode diễn ra trên thiết bị của chủ quán.

## Nhiệm vụ đầu tiên

Đối chiếu với bản BrewPOS trên Mac nếu đã có. Giải nén vào thư mục riêng, so sánh apps/admin-web (gồm ios) và design-system. Giữ các thay đổi riêng trên Mac, nhất là signing team, bundle ID, entitlements và chỉnh sửa Swift. Ghi lại khác biệt trước khi hợp nhất. Nếu đây là bản đầu, làm việc ngay trong thư mục vừa giải nén. MANIFEST.sha256 liệt kê các tệp bàn giao. Có thể kiểm tra tại thư mục gốc bằng `shasum -a 256 -c MANIFEST.sha256`.

Ưu tiên bản iPhone cho chủ quán. Đồng bộ mã nguồn trước, chạy bản gốc để có mốc so sánh rồi tinh chỉnh giao diện đăng nhập Admin theo ảnh tham chiếu trong reference. Mẫu quầy Windows đã được duyệt gồm một cột, nền nâu sữa, logo cốc đồng thau, nút chính đen, nút hiện mật khẩu nằm trong ô và trợ giúp gọn. iOS hiện có màn riêng trong AdminApp.tsx, còn dùng biểu tượng Bean ở phần login. Áp dụng nhận diện và trải nghiệm phù hợp iPhone. Đây là màn tài khoản Cloud dành cho chủ quán. Bộ chọn Nhân viên/Quản trị viên, mở ca và thanh toán thuộc app Windows. Giữ luồng mã Admin thiết lập ban đầu cho trường hợp cần thiết. Chủ quán xác nhận đã có tài khoản Cloud và đã đăng nhập lại trên một bản iPhone trước đây.

## Build và cài lên iPhone

1. Tại thư mục gốc, chạy các lệnh sau với Node.js 24 trở lên (theo engines của Capacitor CLI) và Xcode có hỗ trợ thiết bị. Bản này dùng Capacitor 9, Swift Package Manager và identifier mặc định vn.brewpos.admin.
```sh
cd apps/admin-web
node --version
npm ci
npm run typecheck
npm test
npm run ios:sync
npm run ios:open
```
2. Dùng apps/admin-web/src và design-system làm nguồn sửa chính. ios:sync build web rồi cập nhật native assets. Chạy lại sau khi sửa giao diện. File ios/App/App.xcodeproj là dự án Xcode, có CapApp-SPM bên cạnh. Cần mạng khi tải dependency lần đầu.
3. Trong Xcode, chọn target App, chọn đúng Apple Team tại Signing & Capabilities và chọn iPhone đã tin cậy làm đích chạy. Dùng cùng bundle ID và Team của bản đang cài khi cập nhật. Ưu tiên simulator để kiểm tra bố cục trước. Chủ quán trực tiếp xử lý ký ứng dụng và đăng nhập trên thiết bị khi được yêu cầu. Chạy ⌘R.
4. Origin mặc định trong src/adminTransport.ts là https://brewpos-api-free.brewpos-cloud-api.workers.dev. VITE_BREWPOS_API_ORIGIN là tùy chọn lúc build. Đăng nhập bằng tài khoản Admin Cloud; tài khoản tại quầy dùng cơ sở SQLite riêng. Chủ quán tự nhập thông tin đăng nhập. Hãy dùng dữ liệu thử cho thao tác có ghi như đổi mật khẩu, chỉnh điểm hoặc xác nhận giao dịch.

## Trạng thái theo nguồn

| Nguồn | Kết quả và phạm vi |
|---|---|
| Claude Code | Báo cáo CLAUDE_DEPLOY_BP17_2026-12-16 ghi chủ quán đã duyệt BP-17, đã áp 0017/0018 và triển khai Worker d227983b-2810-4210-8e46-2a557d779875. Đây là mốc ghi trong báo cáo, chưa truy vấn production trong lần bàn giao. Các ghi chú cũ về “chờ deploy BP-17” đã có bản cập nhật này. |
| Claude, tích hợp | Sau sửa POS 016, báo cáo ghi Worker đơn 0 ₫ đạt 3/3, Rust POS → Worker → D1 cục bộ đạt 36/36. Két và doanh thu phải phản ánh tiền thực thu. Đơn trả hoàn toàn bằng điểm có tổng 0. Số đơn có thu tiền loại đơn 0 ₫. |
| Antigravity IDE | Báo cáo và nhật ký BrewPOS ghi các đợt sửa UI quầy, logo, luồng tích điểm và đăng nhập Admin web. Kiểm thử giao diện POS trong báo cáo dùng mock Tauri. Khi đọc lịch sử hóa đơn, lấy điểm từ giao dịch của đơn. Đợi xác nhận SePay trước khi hiện đã thanh toán. |
| Codex Windows | Có mục Khách tích điểm trong Quản trị POS, dùng chung phiên Admin Web, SĐT che mặc định, xem số có audit, chỉnh điểm có lý do, xác nhận và khóa gửi lại. E2E cục bộ cho quản trị bàn/quy tắc/khách đạt 36/36, là bộ khác với E2E đơn 0 ₫. Mẫu đăng nhập quầy một cột đã được cài vào bản Windows, SHA-256 bắt đầu 2C8E155C2921. |
| Claude, đợt 21:25 | Duyệt ca ở quầy, PDF hóa đơn và biên bản A4 đã được bổ sung phía Windows. Duyệt ca lưu trong app_metadata cục bộ. Kiểm tra hợp đồng API trước khi hiển thị trạng thái duyệt trên iPhone. |
| Kiểm tra khi đóng gói | apps/admin-web trên Windows đạt 25/25 test trong 8 tệp và build Vite thành công gồm kiểm tra TypeScript. Build Xcode, ký và cài chính gói này lên iPhone vẫn UNVERIFIED. |

## Kiểm chứng tại Mac

- Màn hình nhỏ 375×812, 390×844 và iPhone thật. Kiểm tra vùng an toàn, bàn phím, hiện/ẩn mật khẩu, VoiceOver, nút chạm tối thiểu 44 pt, tiếng Việt và trạng thái gửi. Dùng màn Tổng quan, Ca, Doanh thu, Hóa đơn và Khách hàng làm các điểm kiểm tra sau login.
- Tách 401 hết phiên, 403 thiếu quyền, timeout, offline và danh sách hóa đơn thực sự trống. src/adminTransport.ts dùng CapacitorHttp cho native, HTTPS và giới hạn tuyến. Timeout kết nối/đọc đều 10 giây. src/api.ts giữ Bearer trong sessionStorage. Kiểm tra việc mở lại, đăng xuất và phản ứng khi phiên bị thu hồi.
- Đối chiếu cùng ngày kinh doanh, cùng ca và cùng mã đơn giữa POS và iPhone. Kiểm tra tiền mặt, QR đã được xác nhận và đơn chỉ đổi điểm. Với khách hàng, kiểm tra SĐT đã che và lịch sử điểm. Trạng thái trống phải khác lỗi mạng. Báo cáo theo ca PASS / FAIL / UNVERIFIED và ghi rõ thiết bị, bản build, bằng chứng đã ẩn thông tin.
- Phạm vi lần bàn giao là mã iOS/Admin và tokens dùng chung. Thay đổi trên Mac cần được chuyển lại hoặc hợp nhất qua một repo riêng được chủ quán duyệt. Gói ZIP là bản chụp một lần. Worker, POS, DB quán và bộ chứng thư ký nằm ngoài gói. Luồng SePay tiền thật, backup/restore R2 thực tế, máy in và pilot cần bằng chứng riêng. Giữ cổng duyệt dự án cho deploy, push và BP-32.

## Nguồn đối chiếu trên Windows

Phiên Claude của dự án, nhật ký Antigravity về BrewPOS, cuộc trao đổi Codex hiện tại và các báo cáo trong docs/reports của dự án Windows. Nguồn chính gồm CLAUDE_DEPLOY_BP17_2026-12-16.md, CLAUDE_E2E_ZERO_TOTAL_2026-12-16.md, CLAUDE_POS_TABLES_LOYALTY_INAPP_2026-12-16.md, ANTIGRAVITY_2026-12-16.md và CODEX_2026-12-16.md. Bản này chỉ mang các kết luận và phạm vi kiểm chứng liên quan đến Mac.
