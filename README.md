# BrewPOS

Ứng dụng bán hàng và quản lý cho **một quán cà phê**:

- **Máy thu ngân trên Windows.** Giao dịch được ghi vào SQLite trước, nên vẫn bán được khi mất mạng.
- **Trang quản trị (Web Admin).** Chạy trên trình duyệt và được đóng gói thành app iPhone bằng Capacitor. Chủ quán dùng nó để xem doanh thu, ca làm và khách tích điểm, và duyệt ca từ xa qua Cloudflare.

## Kiến trúc

```mermaid
flowchart LR
  subgraph Quay["Quầy — Windows"]
    POS["BrewPOS POS<br/>Tauri 2 · React · Rust"] --> DB[("SQLite<br/>offline-first")]
  end
  POS -- "QR chuyển khoản" --> SEPAY["SePay<br/>xác nhận thanh toán"]
  DB -- "hàng đợi đồng bộ<br/>chống trùng" --> API["Cloudflare Worker<br/>Cloud API"]
  API --> D1[("D1")]
  POS -- "bản sao lưu mã hóa" --> API --> R2[("R2")]
  ADMIN["Web Admin<br/>React · Vite"] -- "HTTPS Bearer" --> API
  IOS["App iPhone<br/>Capacitor"] -- "HTTPS Bearer" --> API
```

- **Mất mạng vẫn bán được.** Máy quầy ghi mọi giao dịch vào SQLite trước. Sau đó gửi lên D1 qua hàng đợi có khóa chống trùng.
- **QR chỉ tính khi SePay xác nhận.** Lời khách báo "đã chuyển" không làm đơn thành đã thanh toán.
- **Phân quyền kiểm tra hai lớp.** Ở lớp Rust trên máy quầy, và ở Worker trên Cloud theo vai trò ADMIN / STAFF / DEVICE.

## Giao diện

Mọi ảnh dưới đây chụp bằng **dữ liệu mẫu** có sẵn trong mã nguồn, không phải số liệu thật của quán.

**Bán hàng tại quầy**

![Màn hình bán hàng tại quầy](screenshots/pos-demo.png)

**Mở ca: kiểm tra két và chọn ca**

![Kiểm tra và mở ca làm việc](screenshots/open-shift.png)

**Đóng ca: đếm số tờ từng mệnh giá, tự tính chênh lệch**

![Đóng ca và đếm tiền theo mệnh giá](screenshots/close-shift.png)

**Quản trị ngay trên máy quầy**

![Trang quản trị trên máy quầy](screenshots/admin-desktop.png)

**Web Admin trên máy tính**

![Web Admin – tổng quan](screenshots/admin-demo.png)

**App iPhone: tổng quan, duyệt ca từ xa, khách tích điểm**

<p>
  <img src="screenshots/iphone-overview.png" alt="App iPhone – tổng quan doanh thu" width="250">
  <img src="screenshots/iphone-shift-review.png" alt="App iPhone – duyệt ca có chênh lệch" width="250">
  <img src="screenshots/iphone-customers.png" alt="App iPhone – khách tích điểm, số điện thoại đã che" width="250">
</p>

## Chức năng

**Máy quầy (Windows)**

- **Đăng nhập:** tài khoản riêng cho Quản trị viên và Nhân viên. Sai mã 5 lần thì khóa 15 phút. Không thao tác 15 phút thì tự khóa phiên.
- **Mở ca:** nhập tiền két thực đếm, chọn ca (có ca qua đêm), đối chiếu với mốc chốt ca trước.
- **Bán hàng:**
  - Tìm món, chọn size, thêm topping theo số phần (×1, ×2…; topping ×2 tính giá × 2).
  - Lưu đơn chờ.
  - Một nút **Thanh toán** chung cho mọi đơn, không tách tại quán / mang đi.
- **Thanh toán:** tiền mặt, hoặc QR chuyển khoản xác nhận qua SePay.
- **Tích điểm theo số điện thoại** ngay trong đơn:
  - Đổi điểm được đến 100% hóa đơn. Đơn 0 ₫ vẫn được lưu nhưng không tính vào doanh thu.
  - Điểm nằm trong sổ cái chỉ ghi thêm, chỉ cộng sau khi đơn đã thanh toán thật. Hoàn tiền thì trừ lại.
- **Đóng ca:** đếm số tờ theo mệnh giá. Tự tính tiền kỳ vọng và chênh lệch. Có chênh lệch thì bắt buộc ghi chú, và ca được đánh dấu chờ Admin duyệt.
- **In:**
  - Hàng đợi hóa đơn; lỗi in không làm mất đơn.
  - Khi chưa có máy in, hóa đơn được xuất ra file PDF.
  - Biên bản đóng ca in trên một trang A4.
- **Quản trị trên máy quầy:**
  - Tổng quan, đơn hàng, ca và nhân viên, thực đơn, khách tích điểm.
  - Kho nguyên liệu, chi phí và lợi nhuận tạm tính.
  - Sao lưu SQLite, khởi động cùng Windows.

**Web Admin và app iPhone**

- **Đăng nhập Cloud bằng tên và mật khẩu.**
  - Mật khẩu băm PBKDF2-SHA256. Sai 5 lần khóa 15 phút; có giới hạn theo IP.
  - Phiên Bearer 12 giờ; máy chủ chỉ lưu hash.
  - Đổi mật khẩu hoặc đăng xuất thì thu hồi phiên ở máy chủ.
- **Tổng quan:** doanh thu theo ngày / tuần / tháng, so với cùng kỳ, món bán chạy.
- **Đơn hàng, thực đơn, chi phí và báo cáo, trạng thái đồng bộ.**
- **Ca làm:** xem chênh lệch tiền két và **duyệt ca từ xa**.
  - Gửi một lần nhờ khóa chống trùng.
  - Lưu người duyệt và thời điểm duyệt.
- **Khách tích điểm:** số điện thoại được che với người không đủ quyền. Admin chỉnh điểm phải ghi lý do và có nhật ký.

**Cloud**

- Cloudflare Workers và D1, migration `0001`–`0019`.
- Máy quầy đẩy đơn và ca lên D1, và tải thực đơn từ Cloud về.
- Sao lưu SQLite mã hóa lên R2 (tùy chọn).

**Phạm vi:** một cửa hàng. Đây chưa phải sản phẩm SaaS nhiều khách hàng.

## Trạng thái kiểm chứng

Kết quả chạy ngày **17/12/2026** trên Windows:

| Phần | Kết quả |
| --- | --- |
| POS (React/TypeScript) | **121/121** test Vitest đạt; lint 0 lỗi, typecheck và build đạt |
| POS (Rust/SQLite) | **87/87** test đạt; `cargo fmt`, `clippy -D warnings` đạt; build bộ cài NSIS (chưa ký) đạt |
| Web Admin / app iPhone | **53/53** test Vitest đạt, typecheck và build đạt |
| Cloud API (Worker/D1 cục bộ) | **30/31** đạt; 1 test đăng nhập Admin hỏng khi chạy cả bộ, chạy riêng thì đạt (chập chờn khi máy tải nặng) |

Chi tiết và giới hạn: [PORTFOLIO_STATUS.md](PORTFOLIO_STATUS.md).

**Chưa nghiệm thu, nên chưa dùng bán thật:**

- máy in bill và tem thật;
- giao dịch SePay bằng tiền thật;
- khôi phục từ bản sao lưu R2;
- bấm Duyệt ca trên iPhone thật (mới chỉ xem được ca đã duyệt);
- triển khai bản Web Admin mới nhất lên Cloudflare (API duyệt ca đã chạy trên Worker);
- ký bộ cài Windows;
- chạy thử tại quán.

## Công nghệ

- **POS:** Tauri 2, Rust, React, TypeScript, SQLite.
- **Web Admin / iPhone:** React, TypeScript, Vite, Capacitor.
- **Cloud:** Cloudflare Workers, D1, R2.
- **Thiết kế:** bộ token chung trong [design-system](design-system/).

## Chạy bản nguồn

**Hướng dẫn đầy đủ:** cài máy quầy bằng bộ cài, mở lần đầu, dựng Cloud, Web Admin, app iPhone và xử lý sự cố. Xem [docs/HUONG_DAN_CAI_DAT_VA_CHAY.md](docs/HUONG_DAN_CAI_DAT_VA_CHAY.md). Dưới đây là phần tóm tắt.

Cần:

- Node.js 22 trở lên và npm;
- Rust/MSVC, khi chạy ứng dụng Tauri trên Windows;
- Xcode, khi build app iPhone.

~~~powershell
npm --prefix apps/pos-desktop ci
npm --prefix apps/admin-web ci
npm --prefix apps/cloud-api ci
npm --prefix apps/pos-desktop run test
npm --prefix apps/admin-web run test
npm --prefix apps/cloud-api run test
npm --prefix apps/pos-desktop run tauri:dev
~~~

**Xem giao diện bằng dữ liệu mẫu, không cần Cloud.** Chạy `npm --prefix apps/pos-desktop run dev` hoặc `npm --prefix apps/admin-web run dev`, rồi mở một trong các đường dẫn sau:

- `http://localhost:1420/?demoPosOrder=1`
- `http://localhost:1420/?demoShift=open`
- `http://localhost:1420/?demoCloseShift=1`
- `http://localhost:5175/?demoAdmin=overview`
- `http://localhost:5175/?demoAdmin=shifts`

**Tài liệu thêm:**

- Chạy Cloud API tại máy: [mục 7.2 của hướng dẫn cài đặt](docs/HUONG_DAN_CAI_DAT_VA_CHAY.md#72-cài-thư-viện-và-chạy).
- Quy trình nhánh, commit và pull request: [CONTRIBUTING.md](CONTRIBUTING.md).
- Mẫu cấu hình triển khai một quán: [wrangler.production.example.jsonc](apps/cloud-api/wrangler.production.example.jsonc).
- Build app iPhone: [docs/MOBILE_IOS_ARCHITECTURE.md](docs/MOBILE_IOS_ARCHITECTURE.md).
- Kết nối R2: [docs/R2_SETUP_ONE_SHOP.md](docs/R2_SETUP_ONE_SHOP.md).

## An toàn dữ liệu

Repo không chứa:

- SQLite của quán;
- token SePay hay Cloudflare;
- mật khẩu;
- bộ cài đã ký.

Các tệp `.env`, `.dev.vars`, cấu hình Cloudflare riêng và thư mục sao lưu bị loại khỏi Git. Số điện thoại và token trong test là dữ liệu giả.

**Tài liệu kiến trúc:** [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). **Quy trình nghiệm thu trước khi dùng tiền thật:** [docs/OPERATIONS_BP32.md](docs/OPERATIONS_BP32.md).
