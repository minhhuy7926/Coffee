# BrewPOS V1 — Hướng dẫn Cài đặt & Chạy Ứng dụng (`SETUP_GUIDE.md`)

> **Tài liệu cũ (30/11/2026, giai đoạn phát triển trên Mac).** Hướng dẫn hiện hành: [HUONG_DAN_CAI_DAT_VA_CHAY.md](HUONG_DAN_CAI_DAT_VA_CHAY.md).

- **Phiên bản tài liệu:** `1.0 (BP-02)`
- **Cập nhật:** `2026-11-30 (+07:00)`
- **Phạm vi:** Cài đặt và khởi chạy nền tảng **BrewPOS Terminal** trên `MACOS_DEV` (Apple Silicon), và hướng dẫn chuẩn bị kiểm chứng trên `WINDOWS_CI` / `WINDOWS_REAL`.

---

## 1. Yêu cầu Môi trường Phát triển (`MACOS_DEV` — Apple Silicon)

1. **macOS** với **Xcode** và **Command Line Tools** (`xcode-select --install` nếu chưa có).
2. **Node.js** (đang dùng `v26.13.0` qua `nvm`, `npm 11.20.0`; khuyến nghị Node LTS `v22+` trong CI).
3. **Rust & Cargo** qua bộ cài chính thức `rustup`:
   ```bash
   curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
   ```
   Sau khi cài, đảm bảo `$HOME/.cargo/bin` nằm trong `PATH` (`source "$HOME/.cargo/env"`).

---

## 2. Cài đặt Dependencies

Từ thư mục gốc dự án (`/Users/minhhuy/quanLyCofffee`):

```bash
npm --prefix apps/pos-desktop install
```

*(Hoặc dùng `cd apps/pos-desktop && npm install`. Không dùng `pnpm` hay `yarn` — `npm` + `package-lock.json` là mặc định cho V1.)*

---

## 3. Các lệnh Chạy, Kiểm tra & Build trên macOS

Chạy từ thư mục gốc dự án (nhờ script ủy quyền trong `package.json` gốc) hoặc trực tiếp trong `apps/pos-desktop/`:

| Mục đích | Lệnh từ thư mục gốc | Lệnh trong `apps/pos-desktop/` |
|---|---|---|
| Chạy ứng dụng desktop Tauri 2 (dev) | `npm run tauri:dev` | `npm run tauri:dev` |
| Chạy riêng Vite frontend preview | `npm run dev` | `npm run dev` |
| Kiểm tra ESLint | `npm run lint` | `npm run lint` |
| Kiểm tra TypeScript (`tsc --noEmit`) | `npm run typecheck` | `npm run typecheck` |
| Chạy unit smoke tests (Vitest) | `npm run test` | `npm run test` |
| Build frontend (`tsc` + `vite build`) | `npm run build` | `npm run build` |
| Kiểm tra biên dịch Rust | `cargo check --manifest-path apps/pos-desktop/src-tauri/Cargo.toml` | `cd src-tauri && cargo check` |
| Chạy unit test Rust | `cargo test --manifest-path apps/pos-desktop/src-tauri/Cargo.toml` | `cd src-tauri && cargo test` |

---

## 4. Hướng dẫn Kiểm chứng Windows sau này (`WINDOWS_CI` & `WINDOWS_REAL`)

### 4.1. Trên GitHub Actions (`WINDOWS_CI`)
- Tệp workflow mẫu đã chuẩn bị tại [`.github/workflows/windows-ci.yml`](../.github/workflows/windows-ci.yml) chạy trên `windows-latest`.
- Khi chủ dự án tạo remote GitHub và cấp quyền push, workflow sẽ tự chạy `npm ci`, `lint`, `typecheck`, `test`, `build`, `cargo check`, `cargo test` và `npm run tauri:build` để kiểm tra khả năng đóng gói `.exe`/`.msi`.

### 4.2. Trên máy POS Windows 10/11 x64 thật (`WINDOWS_REAL`)
1. Cài đặt **Microsoft Visual C++ Build Tools (Desktop development with C++)**, **Windows 10/11 SDK**, **Rustup (MSVC toolchain)**, **Node.js LTS**, và đảm bảo **Microsoft Edge WebView2 Runtime** đã cài sẵn.
2. Tại thư mục repo trên Windows, chạy:
   ```powershell
   npm --prefix apps\pos-desktop ci
   npm --prefix apps\pos-desktop run lint
   npm --prefix apps\pos-desktop run typecheck
   npm --prefix apps\pos-desktop run test
   npm --prefix apps\pos-desktop run tauri:dev
   ```
3. Xác nhận cửa sổ **BrewPOS Terminal** hiển thị đúng font tiếng Việt, không lỗi runtime, không crash và kiểm tra bản build `.exe`/`.msi` khi chạy bước đóng gói ở Phase 6 (`BP-31`).
