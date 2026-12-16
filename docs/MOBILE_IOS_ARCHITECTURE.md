# BrewPOS Mobile Admin — Kiến trúc iOS-First (Capacitor) & Mở rộng Android

## 1. Tổng quan kiến trúc

**BrewPOS Mobile** là phần mở rộng di động của ứng dụng quản trị **ADMIN** (`apps/admin-web`), được đóng gói theo định hướng **iOS trước (iOS-first)** bằng **Capacitor** (`vn.brewpos.admin`), sau đó dễ dàng bổ sung nền tảng **Android** trên cùng một codebase.

- **Dùng chung Cloud API và dữ liệu quản trị:**
  - Đăng nhập iPhone bằng tên đăng nhập và mật khẩu Admin Cloud. Tài khoản này gắn với principal **ADMIN** hiện có trong Cloudflare D1. Sau khi xác thực, Worker cấp Bearer token có hạn 12 giờ; D1 chỉ lưu hash của token và mật khẩu.
  - Lần đầu cần vào bằng mã Admin hiện có để thiết lập tên đăng nhập và mật khẩu Cloud. Việc thiết lập chỉ được thực hiện một lần cho mỗi principal. Chủ quán tự đổi mật khẩu ở **Tài khoản → Đổi mật khẩu Cloud**. Khi đổi, mọi phiên cũ và mã Admin ban đầu bị thu hồi. Phần này đã có trong mã nguồn ngày 16/12/2026 nhưng **chờ `DUYET BP-17` mới deploy**.
  - Tài khoản trên máy POS Windows lưu riêng trong SQLite. Có thể chọn cùng tên đăng nhập và mật khẩu khi thiết lập Cloud, nhưng đổi mật khẩu ở máy POS không tự đổi mật khẩu Cloud.
  - Tài khoản `STAFF` bị máy chủ từ chối (`403 FORBIDDEN`) ngay ở tầng Worker API.
  - Mọi thay đổi thực đơn, giá bán, tình trạng hết hàng, bàn hoặc tra cứu doanh thu/đơn hàng đi qua **cùng Cloud API (`apps/cloud-api`)** và đồng bộ an toàn về **BrewPOS Desktop (SQLite)** theo cơ chế offline-first.
- **Tái sử dụng 100% logic & giao diện Admin:**
  - Toàn bộ business services ([`apps/admin-web/src/api.ts`](../apps/admin-web/src/api.ts)) và các màn hình nghiệp vụ (`OverviewPanel`, `OrderHistory`, `MenuManager`, `ShiftsAndStaffPanel`, `TablesManager`, `CostsAndProfitPanel`, `RevenueDashboard`) chạy trực tiếp bên trong WKWebView của iOS.
  - Ở kích thước di động (`<= 767px`), giao diện theo phương án **B "Đen trắng đồng thau"** (xem `DESIGN_SYSTEM.md` v3.0.0):
    - Bottom Navigation 5 mục (`Tổng quan`, `Đơn hàng`, `Thực đơn`, `Báo cáo`, `Tài khoản`). Các mục **Ca & nhân viên**, **Khách hàng** (tích điểm) và **Đồng bộ & sao lưu** nằm trong menu ☰ ở góc trên.
    - Bottom Sheet cho thao tác 1 tay (cập nhật giá/trạng thái bán món ăn nhanh, điều hướng tiện ích & đăng xuất).
    - Hỗ trợ đầy đủ `viewport-fit=cover` và `env(safe-area-inset-top/bottom)` cho iPhone tai thỏ / Dynamic Island.

---

## 2. Cấu trúc iOS Project & Quy trình build trên macOS (Xcode)

Thư mục dự án iOS được khởi tạo tại `apps/admin-web/ios/` với cấu hình [`apps/admin-web/capacitor.config.ts`](../apps/admin-web/capacitor.config.ts):

- **App ID:** `vn.brewpos.admin`
- **App Name:** `BrewPOS Admin`
- **Web Bundle:** `apps/admin-web/dist`
- iOS phục vụ giao diện đóng gói bằng scheme mặc định của Capacitor. Các yêu cầu quản trị dùng CapacitorHttp qua HTTPS đến Worker cấu hình lúc build. Web Admin tiếp tục gọi API cùng origin.

### Chuyển mã nguồn từ máy Windows sang Mac

Thư mục `D:\Projects\quanLyCofffee` không phải git. Hãy nén **mã nguồn**, không nén thư viện, bản build, dữ liệu hay credentials. Chạy lệnh sau trong PowerShell trên Windows (`tar` có sẵn trong Windows 10/11):

```powershell
tar -a -c -f "$env:USERPROFILE\Desktop\brewpos-mac.zip" -C D:\Projects --exclude=node_modules --exclude=target --exclude=dist --exclude=.wrangler --exclude=Pods --exclude=DerivedData --exclude=*.sqlite --exclude=*.sqlite-* --exclude=*.db --exclude=.env* --exclude=*credentials* quanLyCofffee
```

Chép `brewpos-mac.zip` sang Mac bằng USB, AirDrop hoặc iCloud Drive, rồi giải nén. Trước khi chép, mở file zip và xem nhanh danh sách: không được có file `.sqlite`, `.env` hay file chứa token.

### Cài BrewPOS Admin lên iPhone bằng Mac

1. Chuyển bản mã nguồn vừa sửa sang Mac, gồm cả `apps/admin-web/ios` và `design-system`. Giữ nguyên cấu trúc thư mục. Cài Xcode, mở Xcode một lần để hoàn tất thiết lập, và dùng Node.js 24 trở lên.
2. App đã cấu hình sẵn Worker của quán theo địa chỉ đồng bộ lưu trong bản sao SQLite của máy POS. Trong Terminal, tại thư mục gốc vừa giải nén, chạy:

```bash
cd apps/admin-web
npm ci
npm run ios:sync && npm run ios:open
```

Nếu dùng Worker khác, đặt biến môi trường `VITE_BREWPOS_API_ORIGIN` thành origin HTTPS của Worker trước khi chạy `ios:sync`.
3. Kết nối iPhone bằng cáp, mở khóa và chọn **Tin cậy** nếu được hỏi. Trong Xcode, thêm Apple Account ở **Settings → Accounts**, chọn target **App → Signing & Capabilities**, bật **Automatically manage signing**, rồi chọn **Team**. Nếu Xcode báo Bundle Identifier đã có người dùng, đặt mã riêng cho bản demo.
4. Chọn iPhone ở thanh thiết bị của Xcode. Bật **Cài đặt → Quyền riêng tư & Bảo mật → Chế độ nhà phát triển** trên iPhone nếu được yêu cầu, rồi nhấn **⌘R** trong Xcode. Nếu Team đã tham gia Apple Developer Program, chọn đúng Team đó thay cho Personal Team.
5. Worker production đã nhận migration `0016_admin_password_login.sql` và bản mã API mới ngày 16/12/2026. Trên máy Windows, mở Web Admin ở `https://brewpos-api-free.brewpos-cloud-api.workers.dev`. Chọn **Thiết lập đăng nhập lần đầu bằng mã Admin**; lấy giá trị ở dòng `Web Admin Token (43 ky tu)` trong `%LOCALAPPDATA%\BrewPOS\cloudflare-free-credentials.txt`, rồi nhập mã đó trên trang. Vào **Tài khoản Cloud** và tự đặt tên đăng nhập, mật khẩu; không đưa mã hay mật khẩu vào chat hoặc mã nguồn.
6. Đăng xuất trên Web Admin. Trên iPhone, mở **BrewPOS Admin** và đăng nhập bằng tài khoản Cloud vừa tạo. Tài khoản Cloud lưu riêng với tài khoản POS trên Windows, dù có thể chọn cùng tên và mật khẩu.
7. Đối chiếu một ca và một hóa đơn đã đồng bộ với máy POS, rồi so tổng doanh thu cùng ngày. Nếu app báo lỗi mạng, kiểm tra kết nối iPhone và origin đã dùng khi build.

Triển khai production ngày 16/12/2026: Worker version `233c2ab7-00a7-4980-a2bd-bf0978d41188`; kiểm tra `/health` trả 200, endpoint đăng nhập có trên Worker, endpoint thiết lập từ chối yêu cầu thiếu quyền (401), mã Admin cũ xác thực thành công (200). Chưa có tài khoản mật khẩu Cloud tại thời điểm triển khai; đăng nhập bằng tên/mật khẩu trên iPhone thật vẫn cần chủ quán thiết lập và kiểm tra theo bước 5–7.

BrewPOS Admin không có thời hạn dùng thử 7 ngày. Theo [Apple Developer Account](https://developer.apple.com/help/account/basics/about-your-developer-account), giới hạn 7 ngày là của provisioning profile khi Xcode dùng **Personal Team** (tài khoản không gắn với gói Apple Developer Program). Nếu bạn đã tham gia chương trình, hãy kiểm tra Xcode đang chọn đúng Team trả phí. Phiên đăng nhập Admin Cloud hết hạn sau 12 giờ và có thể đăng nhập lại; đó là thời hạn phiên bảo mật, không phải thời hạn sử dụng ứng dụng.

### Danh sách kiểm tra trên iPhone thật

Ghi kết quả từng dòng là **PASS**, **FAIL** hoặc **UNVERIFIED**, kèm ảnh chụp màn hình. Che số tiền hoặc số điện thoại thật nếu cần gửi ảnh cho người khác.

| # | Kiểm tra | Kỳ vọng |
|---|---|---|
| 1 | Đăng nhập đúng / sai mật khẩu | Đúng thì vào Tổng quan. Sai thì báo lỗi, không lộ tài khoản có tồn tại hay không. |
| 2 | Sai 5 lần liên tiếp | Bị khóa 15 phút, báo rõ lý do. |
| 3 | Vuốt tắt app rồi mở lại | Phải đăng nhập lại: phiên lưu trong `sessionStorage`, đây là chủ đích. |
| 4 | Tổng quan, Ca & nhân viên, Đơn hàng/Hóa đơn, Báo cáo | Số liệu khớp máy POS cùng ngày (đối chiếu 1 ca, 1 hóa đơn, tổng doanh thu). |
| 5 | Khách hàng (tích điểm) | Trước khi deploy migration `0017` và Worker mới: hiện thông báo lỗi tải (đúng như dự kiến). Sau deploy: số điện thoại bị che, chỉ "Xem số đầy đủ" mới hiện số. |
| 6 | Đổi mật khẩu Cloud (sau khi deploy BP-17) | Đổi xong vẫn đăng nhập; phiên trên máy khác bị đăng xuất. |
| 7 | Đăng xuất | Quay về màn đăng nhập; nút Quay lại không mở lại được dữ liệu. |
| 8 | Vùng an toàn: tai thỏ / Dynamic Island, thanh Home | Không có nút hay chữ nào bị che; thanh điều hướng dưới không đè lên nội dung. |
| 9 | Bàn phím ảo | Ô đang nhập không bị bàn phím che; gõ tiếng Việt có dấu bình thường. |
| 10 | Mạng yếu | Bật **Cài đặt → Nhà phát triển → Network Link Conditioner → Very Bad Network**: màn hình hiện "Đang tải…" rồi báo lỗi kèm nút thử lại, không treo, không hiện số liệu giả. |
| 11 | Mất mạng hẳn (Chế độ máy bay) | Báo mất kết nối, không đăng xuất bất ngờ, không hiện "đã đồng bộ". |
| 12 | Xoay ngang, cỡ chữ lớn (Trợ năng) | Không vỡ bố cục, không có thanh cuộn ngang. |

[Hướng dẫn chạy ứng dụng trên thiết bị của Apple](https://developer.apple.com/documentation/xcode/running-your-app-on-simulated-or-physical-devices)

---

## 3. Lộ trình bổ sung Android sau giai đoạn iOS

Khi cần phát hành bản Android cho chủ quán dùng điện thoại Android, không phải viết lại giao diện hay API — chỉ chạy ngay trên repo hiện tại:

```bash
cd apps/admin-web
npm install -D @capacitor/android
npx cap add android
npm run build && npx cap sync android
npx cap open android
```
