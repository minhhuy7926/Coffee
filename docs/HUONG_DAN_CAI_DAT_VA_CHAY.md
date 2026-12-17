# Hướng dẫn cài đặt và chạy BrewPOS

Cập nhật ngày 17/12/2026. Tài liệu này hướng dẫn cài và chạy từng phần của BrewPOS cho một quán.

> **Chưa dùng bán thật.** Bộ cài Windows chưa được ký số. Máy in, SePay tiền thật, khôi phục sao lưu và chạy thử tại quán vẫn chưa nghiệm thu. Xem [PORTFOLIO_STATUS.md](../PORTFOLIO_STATUS.md).

## Mục lục

1. [Các phần của BrewPOS](#1-các-phần-của-brewpos)
2. [Cài máy quầy Windows bằng bộ cài](#2-cài-máy-quầy-windows-bằng-bộ-cài)
3. [Mở máy quầy lần đầu](#3-mở-máy-quầy-lần-đầu)
4. [Dựng Cloud trên Cloudflare (làm một lần)](#4-dựng-cloud-trên-cloudflare-làm-một-lần)
5. [Dùng Web Admin](#5-dùng-web-admin)
6. [Cài app iPhone (cần máy Mac)](#6-cài-app-iphone-cần-máy-mac)
7. [Chạy từ mã nguồn (cho lập trình viên)](#7-chạy-từ-mã-nguồn-cho-lập-trình-viên)
8. [Xử lý sự cố thường gặp](#8-xử-lý-sự-cố-thường-gặp)
9. [An toàn dữ liệu](#9-an-toàn-dữ-liệu)

---

## 1. Các phần của BrewPOS

| Phần | Chạy ở đâu | Bắt buộc? |
| --- | --- | --- |
| **Máy quầy** (`apps/pos-desktop`) | Máy tính Windows 10/11 64-bit tại quầy | Có. Bán hàng, mở và đóng ca, tích điểm. Không cần Internet để bán. |
| **Cloud** (`apps/cloud-api`) | Cloudflare Workers + D1 (gói miễn phí) | Không. Cần khi muốn xem và quản lý từ xa. |
| **Web Admin** (`apps/admin-web`) | Trình duyệt; được phục vụ cùng địa chỉ với Cloud | Cần Cloud |
| **App iPhone** (`apps/admin-web/ios`) | iPhone, build bằng Xcode trên Mac | Cần Cloud |

Máy quầy lưu mọi giao dịch vào SQLite trên máy trước, rồi gửi lên Cloud khi có mạng. Tài khoản trên máy quầy và tài khoản Cloud **lưu riêng**: đổi mật khẩu ở bên này không tự đổi bên kia.

---

## 2. Cài máy quầy Windows bằng bộ cài

### 2.1. Lấy file cài đặt

Chọn một trong hai cách:

- **Tải từ GitHub Actions** (cần đăng nhập GitHub có quyền xem repo):
  1. Mở tab **Actions** của repo, chọn lượt chạy **BrewPOS Windows CI** mới nhất có dấu ✓ trên nhánh `main`.
  2. Kéo xuống mục **Artifacts**, tải `brewpos-windows-x64-unsigned-candidate`. Artifact chỉ được giữ 7 ngày.
  3. Giải nén. Bên trong có `BrewPOS_0.1.0_x64-setup.exe` và `installer-sha256.txt`.
- **Tự build trên máy Windows:** làm theo [mục 7.4](#74-build-bộ-cài-windows). File nằm ở `apps\pos-desktop\src-tauri\target\release\bundle\nsis\`.

Nên kiểm tra file không bị hỏng. So kết quả lệnh sau với `installer-sha256.txt`:

```powershell
Get-FileHash -Algorithm SHA256 .\BrewPOS_0.1.0_x64-setup.exe
```

### 2.2. Cài đặt

1. Mở `BrewPOS_0.1.0_x64-setup.exe` và làm theo các bước bằng tiếng Việt. Bộ cài:
   - cài cho tài khoản Windows đang dùng, không cần quyền quản trị;
   - kèm sẵn WebView2, nên cài được cả khi máy không có mạng.
2. Vì bộ cài **chưa ký số**, Windows có thể hiện cảnh báo "nhà phát hành không xác định". Chỉ tiếp tục với file do chính bạn build hoặc tải từ Actions của repo này, và đã khớp SHA-256.
3. Sau khi cài, mở **BrewPOS** từ biểu tượng ngoài màn hình hoặc menu Start.

| Thứ | Nằm ở đâu |
| --- | --- |
| Chương trình | `%LOCALAPPDATA%\BrewPOS\` |
| Dữ liệu bán hàng (SQLite) | `%APPDATA%\com.brewpos.terminal\brewpos.sqlite` |
| Hóa đơn và biên bản ca dạng PDF | `Documents\BrewPOS\` |

### 2.3. Cập nhật lên bản mới

1. **Chốt ca** và đợi đồng bộ xong.
2. **Sao lưu** trong *Quản trị → Cài đặt & Sao lưu*.
3. Chạy bộ cài mới đè lên bản cũ.

Dữ liệu SQLite nằm ở thư mục riêng nên cài đè không xóa dữ liệu. Tuy vậy, việc nâng cấp chưa được nghiệm thu chính thức, nên luôn sao lưu trước.

---

## 3. Mở máy quầy lần đầu

1. **Tạo tài khoản chủ quán.**
   - Lần đầu mở app, màn hình hiện *"Tạo tài khoản chủ quán cho lần sử dụng đầu tiên"*.
   - Nhập tên hiển thị, tên đăng nhập và mật khẩu.
   - Đăng nhập sai 5 lần sẽ bị khóa 15 phút. Sau 15 phút không thao tác, phiên tự khóa.
2. **Tạo tài khoản nhân viên.** Vào *Quản trị → Ca & nhân viên → Quản lý nhân viên POS*.
   - Nhân viên đăng nhập xong phải **mở ca**: chọn ca và nhập tiền két thực đếm, rồi mới bán được.
   - Chủ quán vào thẳng trang *Quản trị*, rồi bấm **Mở quầy bán hàng (POS)** để bán.
3. **Thông tin cửa hàng và thanh toán QR.**
   - Vào *Quản trị → Cài đặt & Sao lưu → Cửa hàng & Ngân hàng → Mở Cài đặt cửa hàng*.
   - Điền thông tin quán và cấu hình SePay cho QR chuyển khoản.
   - Đơn QR chỉ được tính là đã thanh toán khi SePay xác nhận.
4. **Kết nối Cloud (không bắt buộc).** Cần dựng Cloud trước, xem [mục 4](#4-dựng-cloud-trên-cloudflare-làm-một-lần).
   - Vào *Quản trị → Cài đặt & Sao lưu → Lưu trữ & Đồng bộ dữ liệu Cloud*.
   - Nhập **Địa chỉ máy chủ Cloud (URL)**, là Worker URL.
   - Nhập **Mã kết nối thiết bị**, là `POS Device Token`, đủ 43 ký tự.
   - Bật **Tự động đồng bộ nền**. Máy quầy sẽ gửi dữ liệu mỗi 60 giây, và ngay sau mỗi lần thanh toán, mở ca, bàn giao hoặc đóng ca.
   - Bấm lưu. Thẻ trạng thái phải chuyển sang **"Đã đồng bộ đơn & ca"**.
5. **Sao lưu.** Trong *Cài đặt & Sao lưu*, chọn thư mục sao lưu. Nên dùng ổ thứ hai hoặc USB, không dùng cùng ổ với Windows.
6. **Khởi động cùng Windows (tùy chọn).** Bật thẻ *Khởi động cùng Windows* ở cùng màn hình.

---

## 4. Dựng Cloud trên Cloudflare (làm một lần)

Cần:

- một tài khoản Cloudflare (gói miễn phí là đủ);
- Node.js 24;
- mã nguồn repo trên máy Windows.

Mở PowerShell **tại thư mục gốc repo**:

```powershell
npm --prefix apps/admin-web ci
npm --prefix apps/admin-web run build
npm --prefix apps/cloud-api ci
powershell -ExecutionPolicy Bypass -File scripts\setup-cloudflare-free.ps1
```

**Phải build Web Admin trước**, vì Worker phục vụ luôn thư mục `apps/admin-web/dist`. Script sẽ:

1. Mở trình duyệt để bạn đăng nhập Cloudflare (bấm **Allow**).
2. Tạo hoặc dùng lại D1 `brewpos-free`, rồi ghi `apps/cloud-api/wrangler.free.jsonc`. Tệp này đã nằm trong `.gitignore`.
3. Áp toàn bộ migration trong `apps/cloud-api/migrations` lên D1.
4. Deploy Worker `brewpos-api-free`.
5. Tạo hai mã bí mật và lưu vào `%LOCALAPPDATA%\BrewPOS\cloudflare-free-credentials.txt`:
   - `POS Device Token`: dùng cho máy quầy;
   - `Web Admin Token`: mã Admin ban đầu.

> Không gửi tệp credentials, token hay mật khẩu qua chat, email hoặc GitHub.

**Cập nhật Cloud khi có migration hoặc mã Worker mới.** Theo quy trình dự án, mỗi lần deploy cần chủ quán duyệt.

1. Xuất bản sao D1 trước khi cập nhật:

   ```powershell
   cd apps/cloud-api
   New-Item -ItemType Directory -Force "$env:USERPROFILE\Documents\BrewPOS-backups" | Out-Null
   npx wrangler d1 export brewpos-free --remote --output "$env:USERPROFILE\Documents\BrewPOS-backups\d1-truoc-cap-nhat.sql" -c wrangler.free.jsonc
   ```

2. Áp migration mới, build lại Web Admin, rồi deploy:

   ```powershell
   npx wrangler d1 migrations apply brewpos-free --remote -c wrangler.free.jsonc
   npm --prefix ../admin-web run build
   npx wrangler deploy -c wrangler.free.jsonc
   ```

Kiểm tra sau khi deploy: mở `<Worker URL>/health` phải trả về trạng thái tốt.

---

## 5. Dùng Web Admin

1. Mở Worker URL bằng trình duyệt, ví dụ `https://brewpos-api-free.<tên-tài-khoản>.workers.dev`.
2. **Lần đầu:**
   - Bấm **Thiết lập đăng nhập lần đầu bằng mã Admin** và dán `Web Admin Token` từ tệp credentials.
   - Vào **Tài khoản Cloud**, tự đặt tên đăng nhập và mật khẩu.
   - Việc thiết lập chỉ làm được một lần.
3. **Các lần sau:** đăng nhập bằng tên và mật khẩu Cloud.
   - Phiên có hạn 12 giờ.
   - Đổi mật khẩu ở **Đổi mật khẩu Cloud**. Khi đổi, các phiên cũ bị thu hồi.
4. Nhân viên (STAFF) không vào được Web Admin; máy chủ trả lỗi 403.

---

## 6. Cài app iPhone (cần máy Mac)

Cần:

- máy Mac có Xcode (mở Xcode một lần để hoàn tất thiết lập);
- Node.js 24 trở lên;
- iPhone và cáp nối.

```bash
cd apps/admin-web
npm ci
npm run typecheck
npm test
npm run ios:sync
npm run ios:open
```

- `ios:sync` build giao diện rồi chép vào dự án Xcode. Chạy lại mỗi khi sửa giao diện.
- App gọi Worker mặc định ghi trong `src/adminTransport.ts`. Nếu dùng Worker khác, đặt biến `VITE_BREWPOS_API_ORIGIN` thành địa chỉ HTTPS của Worker trước khi chạy `ios:sync`:

  ```bash
  VITE_BREWPOS_API_ORIGIN=https://brewpos-api-free.<tên-tài-khoản>.workers.dev npm run ios:sync
  ```

Trong Xcode:

1. Chọn target **App → Signing & Capabilities**, bật **Automatically manage signing** và chọn **Team**.
2. Cắm iPhone, chọn **Tin cậy** trên máy. Nếu được hỏi, bật **Cài đặt → Quyền riêng tư & Bảo mật → Chế độ nhà phát triển**.
3. Chọn iPhone ở thanh thiết bị rồi bấm **⌘R**.
4. Đăng nhập app bằng tài khoản Cloud đã tạo ở [mục 5](#5-dùng-web-admin).

Nếu dùng **Personal Team** (Apple ID miễn phí), app hết hạn sau 7 ngày và phải cài lại. Tài khoản Apple Developer Program trả phí không bị giới hạn này.

Chi tiết và danh sách kiểm tra trên iPhone thật: [MOBILE_IOS_ARCHITECTURE.md](MOBILE_IOS_ARCHITECTURE.md).

---

## 7. Chạy từ mã nguồn (cho lập trình viên)

### 7.1. Công cụ cần cài trên Windows

Theo [hướng dẫn Tauri cho Windows](https://v2.tauri.app/start/prerequisites/):

- **Node.js 24 LTS.** CI dùng Node 22 cho máy quầy; app iPhone cần Node 24.
- **Rust** qua `rustup`, toolchain MSVC: `rustup default stable-msvc`.
- **Microsoft C++ Build Tools**, mục *Desktop development with C++*.
- **WebView2 Runtime.** Windows 11 đã có sẵn.
- **Git.**

Lấy mã nguồn:

```powershell
git clone https://github.com/minhhuy7926/Coffee.git
cd Coffee
```

### 7.2. Cài thư viện và chạy

```powershell
npm --prefix apps/pos-desktop ci
npm --prefix apps/admin-web ci
npm --prefix apps/cloud-api ci
```

| Việc | Lệnh (tại thư mục gốc) |
| --- | --- |
| Chạy app máy quầy (cửa sổ Tauri, dữ liệu SQLite thật trên máy) | `npm run tauri:dev` |
| Chỉ chạy giao diện máy quầy trên trình duyệt (`http://localhost:1420`) | `npm run dev` |
| Chạy Web Admin trên trình duyệt (`http://localhost:5175`) | `npm run admin:dev` |
| Chạy Cloud API tại máy với D1 cục bộ | `npm --prefix apps/cloud-api run migration:local`, rồi `npm --prefix apps/cloud-api run dev` |

Lần đầu `tauri:dev` phải biên dịch Rust, nên mất vài phút.

**Chạy Cloud tại máy:**

- Worker cục bộ chỉ có API. Mở `http://localhost:8787/health` để kiểm tra; trang gốc báo 404 là bình thường.
- Khi Worker cục bộ đang chạy, `npm run admin:dev` tự chuyển các lệnh `/api` sang cổng 8787.
- D1 cục bộ chưa có tài khoản Admin. Muốn đăng nhập thật vào Worker cục bộ, phải tạo principal `ADMIN` và token trong D1 cục bộ: làm như bước tạo mã trong `scripts/setup-cloudflare-free.ps1`, nhưng dùng `--local` thay cho `--remote`. Chỉ để xem giao diện thì dùng dữ liệu mẫu ở mục 7.3 là đủ.

### 7.3. Xem giao diện bằng dữ liệu mẫu

Không cần Cloud và không ghi vào SQLite. Chỉ có tác dụng khi chạy bằng `npm run dev` hoặc `npm run admin:dev`.

| Màn hình | Địa chỉ |
| --- | --- |
| Bán hàng có sẵn giỏ hàng | `http://localhost:1420/?demoPosOrder=1` |
| Mở ca | `http://localhost:1420/?demoShift=open` |
| Đóng ca, đếm tiền | `http://localhost:1420/?demoCloseShift=1` |
| Quản trị trên máy quầy | `http://localhost:1420/?demoAdminDesktop=dashboard` |
| Màn đăng nhập máy quầy | `http://localhost:1420/?demoLogin=login` (hoặc `bootstrap`) |
| Web Admin | `http://localhost:5175/?demoAdmin=overview` (hoặc `orders`, `shifts`, `menu`, `customers`, `costs`, `sync`) |

### 7.4. Build bộ cài Windows

```powershell
cd apps/pos-desktop
npm run tauri:build -- --bundles nsis
```

Kết quả: `src-tauri\target\release\bundle\nsis\BrewPOS_0.1.0_x64-setup.exe`, khoảng 300 MB vì kèm WebView2. Bản này **chưa ký số**.

### 7.5. Kiểm tra trước khi đẩy lên GitHub

CI (`.github/workflows/windows-ci.yml`) chạy các bước dưới đây với mọi pull request vào `main`. Chạy trước trên máy để khỏi bị báo đỏ:

```powershell
cd apps/pos-desktop
npm run lint
npm run typecheck
npm run test
npm run build
cd src-tauri
cargo fmt --check
cargo clippy --all-targets -- -D warnings
cargo test
```

Ngoài CI, nên chạy thêm:

- `npm --prefix apps/admin-web run test` và `npm --prefix apps/admin-web run typecheck`;
- `npm --prefix apps/cloud-api run test`. Bộ này chậm, khoảng 10 phút, vì mỗi tệp test khởi động một Worker cục bộ.

---

## 8. Xử lý sự cố thường gặp

| Hiện tượng | Cách xử lý |
| --- | --- |
| Máy quầy báo *"Chưa cấu hình URL Cloudflare Worker hoặc Device Token (43 ký tự)"* | Nhập lại URL và mã ở *Cài đặt & Sao lưu*. Mã phải đủ 43 ký tự, chỉ gồm chữ, số, `-` hoặc `_`. |
| Thẻ đồng bộ báo **lỗi** hoặc **xung đột** | Kiểm tra Internet và mở `<Worker URL>/health`. Đơn vẫn được lưu trên máy. Khi có mạng, máy quầy tự gửi lại nếu đã bật *Tự động đồng bộ nền*. |
| `npm run dev` báo cổng 1420 hoặc 5175 đang bận | Tắt cửa sổ dev cũ đang chạy, hoặc phiên `tauri:dev` khác. |
| `tauri:dev` hoặc `tauri:build` báo thiếu `link.exe` hoặc MSVC | Cài *Desktop development with C++* trong Visual Studio Build Tools, rồi chạy `rustup default stable-msvc`. |
| App iPhone báo lỗi mạng | Kiểm tra mạng của iPhone, và địa chỉ Worker đã dùng khi chạy `ios:sync`. |
| App iPhone tự mất sau 7 ngày | Do dùng Personal Team; xem [mục 6](#6-cài-app-iphone-cần-máy-mac). |
| Đóng ca bị yêu cầu ghi chú | Tiền thực đếm khác tiền kỳ vọng. Ghi lý do; ca sẽ được đánh dấu chờ Admin duyệt. |
| Chưa có máy in | Chọn **Lưu file PDF (chưa có máy in)**. Hóa đơn và biên bản ca được lưu vào `Documents\BrewPOS\`. |

---

## 9. An toàn dữ liệu

**Không đưa lên GitHub:**

- `brewpos.sqlite` và thư mục sao lưu;
- tệp `cloudflare-free-credentials.txt`;
- `apps/cloud-api/wrangler.free.jsonc`;
- các tệp `.env` và `.dev.vars`.

Các tệp này đã nằm trong `.gitignore`.

**Chỉ dùng dữ liệu thử khi kiểm tra.** Không dùng dữ liệu thật cho các thao tác ghi như đổi mật khẩu, chỉnh điểm hay hoàn tiền.

**Trước khi bán thật,** làm theo [OPERATIONS_BP32.md](OPERATIONS_BP32.md) và [PILOT_CHECKLIST_BP32.md](PILOT_CHECKLIST_BP32.md).
