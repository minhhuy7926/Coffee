# BrewPOS V1 — Môi trường Phát triển & Phiên bản Công cụ (`DEVELOPMENT_ENVIRONMENT.md`)

- **Phiên bản tài liệu:** `1.0 (BP-02)`
- **Cập nhật:** `2026-11-30 (+07:00)`
- **Môi trường chính:** `MACOS_DEV` (`macOS 26.0.1`, `BuildVersion: 25A362`, `Darwin 25.0.0`, Apple Silicon `arm64`)
- **CI & Production Target:** `WINDOWS_CI` (GitHub Actions `windows-latest`) → `WINDOWS_REAL` (`Windows 10/11 x64`)

---

## 1. Bảng Công cụ & Phiên bản Thực tế (`BP-02`)

| Công cụ | Trạng thái | Đường dẫn / Phiên bản thực tế | Ghi chú cho V1 |
|---|---|---|---|
| **macOS** | **VERIFIED** | `macOS 26.0.1 (25A362)` (`arm64`) | Môi trường phát triển chính |
| **Xcode & CLT** | **VERIFIED** | `Xcode 26.3 (17C529)`, `Apple clang 17.0.0` | Biên dịch nền tảng native Tauri trên macOS |
| **Node.js** | **VERIFIED** | `v26.13.0` (`/Users/minhhuy/.nvm/versions/node/v26.13.0/bin/node`) | Giữ nguyên vì chạy tốt Vite/Vitest/ESLint/Tauri 2 trên máy dev; CI dùng Node `22` LTS |
| **npm / npx** | **VERIFIED** | `11.20.0` | Package manager mặc định (`apps/pos-desktop/package-lock.json`) |
| **Git** | **VERIFIED** | `git version 2.50.1 (Apple Git-155)` | Đã `git init -b main` cục bộ; chưa tạo remote, chưa commit |
| **rustup** | **VERIFIED (mới cài)** | `rustup 1.29.3 (edbc831ce 2026-11-02)` | Cài từ nguồn chính thức `https://sh.rustup.rs` (`static.rust-lang.org`) |
| **rustc** | **VERIFIED (mới cài)** | `rustc 1.100.1 (20ddd0171 2026-11-25)` | Toolchain `stable-aarch64-apple-darwin` |
| **cargo** | **VERIFIED (mới cài)** | `cargo 1.100.1 (3acc79c0c 2026-11-05)` | Đã chạy thành công `cargo check`, `cargo test`, `tauri dev` |
| **Tauri CLI & API** | **VERIFIED (cài cục bộ)** | `@tauri-apps/cli ^2.9.6`, `@tauri-apps/api ^2.9.1`, `tauri 2.13.0` | Khởi chạy cửa sổ `BrewPOS Terminal` trên macOS |
| **React / TS / Vite / Vitest** | **VERIFIED (cài cục bộ)** | `react 19.0.0`, `typescript 5.8.3`, `vite 6.4.6`, `vitest 3.2.7` | Lint, typecheck, unit test và build đều PASS |
| **Windows CI (`windows-latest`)** | **UNVERIFIED** | Workflow `.github/workflows/windows-ci.yml` | Chưa có remote GitHub; chưa chạy runner |
| **Windows Real (`WINDOWS_REAL`)** | **UNVERIFIED** | MSVC / Windows SDK / WebView2 / Máy in nhiệt / `.exe`/`.msi` | Bắt buộc kiểm chứng trên Windows 10/11 x64 trước phát hành |

---

## 2. Giới hạn Không cài trong `BP-02`
- **Không** cài `wrangler`, `playwright`, SDK ngân hàng, hoặc SQLite plugin (chưa tới bước tương ứng).
- **Không** cài Windows SDK / MSVC trực tiếp trên macOS (đã thống nhất kiểm tra qua `WINDOWS_CI` và `WINDOWS_REAL`).
- **Không** chạy launcher/binary hay bật hooks của Impeccable (`telemetry: false`), không chạy script Python của `ui-ux-pro-max`.
