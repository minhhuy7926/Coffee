# BrewPOS — Báo cáo Kiểm toán Môi trường & Workspace (`BP-00`)

- **Bước:** `BP-00` — *Workspace & Development Environment Audit* (Phase 0)
- **Thời điểm kiểm toán:** `2026-11-30 (+07:00)`
- **Workspace kiểm tra:** `/Users/minhhuy/quanLyCofffee`
- **Hệ điều hành thực tế đang chạy:** `macOS 26.0.1` (`BuildVersion: 25A362`), `Darwin 25.0.0`, kiến trúc Apple Silicon `arm64`
- **Môi trường đích theo kiến trúc BrewPOS:** Windows Desktop POS (`E:\quanLyCofffee` trong tài liệu thiết kế/prompt)
- **Chính sách an toàn áp dụng:** Chỉ đọc/kiểm kê; không tự cài công cụ/dependency, không chạy `git init`, không chỉnh sửa mã nguồn hay tài sản thiết kế gốc, không chạy launcher/executable của Impeccable, không bật hooks, không đổi telemetry, không chạy Python script của `ui-ux-pro-max`.

## Định nghĩa trạng thái kiểm toán

- **VERIFIED:** Đã chạy lệnh kiểm tra thực tế và xác nhận phiên bản/trạng thái đầu ra.
- **MISSING:** Không tìm thấy công cụ, thư mục hoặc tệp cấu hình trên máy hiện tại.
- **BLOCKED:** Không thể thực thi hoặc kiểm chứng trên hệ điều hành hiện tại (`macOS`) do phụ thuộc đặc thù Windows hoặc chính sách an toàn.
- **UNVERIFIED:** Chưa thể kiểm chứng thực tế trên máy đích Windows / phần cứng thực tế.

---

## 1. Bảng Tổng hợp PASS / BLOCKED / MISSING / UNVERIFIED

| Hạng mục kiểm toán | Trạng thái | Tóm tắt kết quả thực tế | Ghi chú / Ảnh hưởng |
|---|---|---|---|
| 1. Cấu trúc workspace & tài sản UI gốc | **VERIFIED (PASS)** | `185` tệp nền trước BP-00; `0` mã nguồn ứng dụng; 6 tài sản UI/Design System nguyên vẹn | Bảo toàn tuyệt đối SHA-256 baseline |
| 2. Git binary & trạng thái repository | **VERIFIED (binary) / MISSING (repo)** | `git version 2.50.1 (Apple Git-155)` có sẵn; `.git` và `.gitignore` **chưa tồn tại** (`git status` exit `128`) | Chưa chạy `git init`; cần quyết định trước `BP-02` |
| 3. Node.js / npm / pnpm | **VERIFIED (Node/npm) / MISSING (pnpm)** | `node v26.13.0`, `npm 11.20.0`, `npx 11.20.0` qua nvm; `pnpm`, `yarn`, `corepack`, `bun` đều **MISSING** | Lưu ý tương thích Node v26 vs LTS 20/22 |
| 4. Rust & Cargo | **MISSING** | `rustc`, `cargo`, `rustup` **MISSING**; `~/.cargo/bin` không tồn tại | Chặn `BP-02` (khởi tạo Tauri 2); chưa chặn `BP-01` |
| 5. Tauri 2 prerequisites trên macOS | **PARTIAL (Xcode VERIFIED / Rust & CLI MISSING)** | `Xcode 26.3` (`17C529`), CLT `26.3.0`, `clang 17.0.0` có sẵn; `rustc`/`cargo`/`tauri` CLI **MISSING** | Cần cài Rust + `@tauri-apps/cli` ở `BP-02` |
| 6. Điều kiện build & chạy Windows tương lai | **BLOCKED (trên macOS) / UNVERIFIED (Windows)** | `Windows SDK / MSVC`, `WebView2 Runtime`, `makensis`, `cargo-xwin`, `x86_64-pc-windows-msvc` không kiểm chứng được trên macOS | Bắt buộc có chiến lược build & QA trên Windows thật |
| 7. Công cụ kiểm thử, SQLite & Cloudflare | **PARTIAL** | `sqlite3 3.51.0` & Chrome/Edge/Safari **VERIFIED**; `wrangler`, `playwright`, `vitest`, `jest` **MISSING** | `vitest`/`playwright` cài theo repo ở `BP-02`; `wrangler` ở `BP-16` |
| 8. Python & Bộ 4 Agent Skills | **VERIFIED (PASS)** | Đủ 4 `SKILL.md` tại `.agents/skills/`; `python3 3.15.2` có sẵn (khác mô tả stub Windows); `hooks.json` **ABSENT**, `telemetry: false` | Dùng ở chế độ tài liệu/tham chiếu an toàn |

---

## 2. Cấu trúc Workspace & Tài sản Thiết kế Hiện có

- **Tổng số tệp nền trước khi thực thi `BP-00`:** `185` tệp.
- **Trạng thái mã nguồn ứng dụng & cấu hình dự án:** Chưa khởi tạo (`0` tệp app source). Các thành phần sau đều **ABSENT**:
  - `package.json`, `Cargo.toml`, `src-tauri/`, `src/`, `apps/`, `packages/`, `wrangler.toml`, `.gitignore`, `.env`.
- **Tài sản Design System & Quy chuẩn UI đã xác minh nguyên vẹn (bảo toàn 100%):**

| Tệp | Kích thước (bytes) | Kiểm chứng cấu trúc / chỉ số | SHA-256 baseline |
|---|---:|---|---|
| `AGENTS.md` | 6,175 | Quy chuẩn UI & an toàn nghiệp vụ gốc BrewPOS | `6d85e60991b069efc0b983ce4c429537253a61a722d18bff5b144836e88a51c3` |
| `DESIGN_SYSTEM.md` | 15,421 | Hệ màu WCAG AA, Be Vietnam Pro, VND `tabular-nums`, Lucide SVG, 7+ trạng thái | `922eaf70085ffeb9e31c5aa0d5946def18ee851d36ceb05233227421940d737f` |
| `UI_GUIDELINES.md` | 13,621 | Split-pane POS Windows, chuột/phím/IME/touch >=44px, quy trình 4 skills, screenshot matrix | `d934d978ab62b593fce76a93a10707ce6145aa137eea9b4c37a97a66486d1ec9` |
| `design-system/tokens.json` | 12,855 | JSON hợp lệ (`$schema`, `$description`, `primitive`, `semantic`, `component`) | `3a871314efff8a67fdbe31a710c692ab35635a5bfb3f3cbbe1cf6d7327582fc4` |
| `design-system/tokens.css` | 7,708 | `148` biến `--*` duy nhất (`151` dòng khai báo gồm 3 override `prefers-reduced-motion`), `66` tham chiếu `var()` | `7d99381095c400fa2aa42d48a1c1d35e492513ff0f4e36d9d839e65a5a9cb5fa` |
| `.impeccable/config.json` | 25 | Nội dung xác thực: `{"telemetry": false}` | `ba8cf919027df810a5b7ccc8a5332c9cf15c39ec375cbce5006276dbee1eb9e6` |

- **Hệ thống tài liệu V3 hiện có:** `PROMPT_START.md`, `PROMPT_CONTINUE.md`, `README.md`, `docs/ROADMAP.md`, `docs/SKILL_ROUTING_MATRIX.md`, `docs/PROMPT_USAGE_GUIDE.md`, `docs/TEST_STRATEGY.md`, `docs/TEST_MATRIX.md`, `docs/UI_BASELINE_INTEGRATION.md`, `docs/PROGRESS_TEMPLATE.md`, `docs/ACCEPTANCE_TEMPLATE.md`, `docs/TEST_EXECUTION_TEMPLATE.md`, `docs/antigravity/AGENTS_MERGE_ADDENDUM.md`, `docs/antigravity/AGENTS_V2_REFERENCE.md`, `docs/prompts/PHASE_0..6.md`, `docs/prompts/steps/BP-00..32.md`, `docs/testcases/PHASE_0..6.md`.

---

## 3. Git & Trạng thái Repository

| Thành phần | Trạng thái | Đường dẫn / Đầu ra thực tế |
|---|---|---|
| `git` CLI | **VERIFIED** | `/usr/bin/git` → `git version 2.50.1 (Apple Git-155)` |
| Thư mục `.git` | **MISSING** | `git status` thoát mã `128`: `fatal: not a git repository (or any of the parent directories): .git` |
| `.gitignore` | **MISSING** | Chưa có file `.gitignore` bảo vệ trước khi khởi tạo code/build/SQLite DB |

- **Ghi chú:** Không tự chạy `git init` trong `BP-00` theo đúng ràng buộc. Nên khởi tạo Git và `.gitignore` trước hoặc ngay đầu `BP-02`.

---

## 4. Node.js, npm, pnpm & Hệ sinh thái JS

| Công cụ | Trạng thái | Đường dẫn / Phiên bản thực tế |
|---|---|---|
| `node` | **VERIFIED** | `/Users/minhhuy/.nvm/versions/node/v26.13.0/bin/node` → `v26.13.0` |
| `npm` | **VERIFIED** | `/Users/minhhuy/.nvm/versions/node/v26.13.0/bin/npm` → `11.20.0` |
| `npx` | **VERIFIED** | `/Users/minhhuy/.nvm/versions/node/v26.13.0/bin/npx` → `11.20.0` |
| `pnpm` | **MISSING** | Không có trên `PATH` |
| `yarn` | **MISSING** | Không có trên `PATH` |
| `corepack` | **MISSING** | Không có trên `PATH` |
| `bun` | **MISSING** | Không có trên `PATH` |

- **Lưu ý kỹ thuật (Watch-item):** Máy đang dùng `node v26.13.0` qua `nvm`. Một số gói native/CLI (Tauri tooling, Wrangler/workerd, Playwright) thường ổn định nhất trên Node LTS (`v20` / `v22`). Chủ dự án nên cân nhắc dùng `npm` (đã có sẵn) hoặc cài `pnpm`, và kiểm tra/chốt phiên bản Node cho `BP-02`.

---

## 5. Rust & Cargo

| Công cụ | Trạng thái | Kết quả kiểm tra thực tế |
|---|---|---|
| `rustc` | **MISSING** | Không tìm thấy trên `PATH` |
| `cargo` | **MISSING** | Không tìm thấy trên `PATH` |
| `rustup` | **MISSING** | Không tìm thấy trên `PATH` |
| `~/.cargo/bin` | **MISSING** | `/Users/minhhuy/.cargo/bin: No such file or directory` |

- **Ảnh hưởng:** Chưa thể chạy `cargo`, biên dịch backend Rust/SQLite hoặc chạy Tauri 2 desktop app cho đến khi cài `rustup` (sẽ là điều kiện bắt buộc trước `BP-02`).

---

## 6. Công cụ Phát triển Tauri 2 trên macOS

| Thành phần | Trạng thái | Kết quả kiểm tra thực tế |
|---|---|---|
| `Xcode` | **VERIFIED** | `Xcode 26.3`, `Build version 17C529` (`xcode-select -p`: `/Applications/Xcode.app/Contents/Developer`) |
| `Command Line Tools` | **VERIFIED** | `com.apple.pkg.CLTools_Executables` version `26.3.0.0.1.1771626560` |
| `clang` | **VERIFIED** | `/usr/bin/clang` → `Apple clang version 17.0.0 (clang-1700.6.4.2)` |
| `Rust / Cargo` | **MISSING** | Bắt buộc cho phần lõi Rust của Tauri 2 |
| `tauri` / `cargo-tauri` CLI | **MISSING** | Chưa có CLI global (có thể cài `@tauri-apps/cli` cục bộ trong `devDependencies` ở `BP-02`) |

---

## 7. Điều kiện Build & Nghiệm thu Ứng dụng Windows về sau

Vì môi trường phát triển hiện tại là **macOS (`arm64`)** nhưng sản phẩm BrewPOS đích chạy trên **Windows desktop**, các thành phần đặc thù Windows không thể kiểm chứng tại chỗ:

| Điều kiện Windows đích | Trạng thái trên macOS | Trạng thái trên Windows đích | Ghi chú |
|---|---|---|---|
| Windows SDK & MSVC Build Tools (`cl.exe`, `link.exe`) | **BLOCKED** | **UNVERIFIED** | Cần thiết để build native Windows Tauri 2 chính thức |
| Microsoft Edge WebView2 Runtime (Windows) | **BLOCKED** | **UNVERIFIED** | Runtime hiển thị của Tauri 2 trên Windows |
| Windows Installer toolchain (`NSIS` / `makensis`, `WiX`) | **MISSING / BLOCKED** | **UNVERIFIED** | `makensis` không có trên macOS; liên quan `BP-31` |
| Cross-compile tools trên macOS (`cargo-xwin`, target `x86_64-pc-windows-msvc`) | **MISSING** | — | Tùy chọn nếu muốn cross-check biên dịch từ macOS |
| Kiểm thử phần cứng & OS Windows (DPI `100%/125%/150%`, ClearType, cảm ứng, máy in 58/80mm) | **BLOCKED** | **UNVERIFIED** | Không thể thay thế bằng kiểm thử trên macOS |

**Các phương án khả thi cho bước build & nghiệm thu Windows (chờ chủ dự án quyết định):**
1. **Phát triển trên macOS + build & nghiệm thu trực tiếp trên máy Windows thật / Windows VM** (khuyến nghị cho Phase 2–6 khi đụng máy in, DPI, installer).
2. **Thiết lập CI GitHub Actions `windows-latest`** để build `.exe`/`.msi` sạch và chạy unit/integration tests trên Windows tự động, kết hợp smoke test thủ công trên máy POS Windows thật.
3. **Cross-compile thử nghiệm trên macOS** (cài `rustup target add x86_64-pc-windows-msvc` + `cargo-xwin` + `makensis`) — lưu ý vẫn **bắt buộc** chạy nghiệm thu thực tế trên Windows thật trước khi ký duyệt go-live (`BP-31`/`BP-32`).

---

## 8. Công cụ Kiểm thử, SQLite, Cloudflare & Trình duyệt

| Công cụ | Trạng thái | Đường dẫn / Phiên bản thực tế | Ghi chú áp dụng |
|---|---|---|---|
| `sqlite3` CLI | **VERIFIED** | `/usr/bin/sqlite3` → `3.51.0 2025-06-12` (64-bit) | Hữu ích kiểm tra DB local từ Phase 2 |
| `Google Chrome` | **VERIFIED** | `/Applications/Google Chrome.app` | Dùng cho kiểm tra giao diện & chụp screenshot đa độ phân giải |
| `Microsoft Edge` | **VERIFIED** | `/Applications/Microsoft Edge.app` | Dùng cùng nhân Chromium/WebView2 để kiểm tra rendering |
| `Safari` | **VERIFIED** | `/Applications/Safari.app` | Có sẵn trên macOS |
| `Homebrew` | **VERIFIED** | `/opt/homebrew/bin/brew` → `Homebrew 7.0.12` | Có sẵn nếu chủ dự án muốn cài công cụ bổ sung |
| `python3` | **VERIFIED** | `/opt/homebrew/bin/python3` → `Python 3.15.2` (`python` alias **MISSING**) | Khác với tài liệu Windows (nơi báo stub); không tự chạy script |
| `wrangler` | **MISSING** | Không có trên `PATH` | Cần từ `BP-16` (Phase 3 — Cloudflare Workers + D1) |
| `playwright` | **MISSING** | Không có global CLI | Cài làm `devDependency` trong `BP-02` hoặc Phase 1/4 để tự động hóa screenshot matrix |
| `vitest` / `jest` | **MISSING** | Không có global CLI | `vitest` sẽ được cài theo repo ở `BP-02` |

---

## 9. Kiểm kê 4 Agent Skills (Chỉ đọc & Bảo mật)

| Skill | Đường dẫn `SKILL.md` đã xác minh | Cấu trúc & Dependency | Kiểm tra an toàn & Tuân thủ | Giai đoạn BrewPOS áp dụng (`SKILL_ROUTING_MATRIX.md`) |
|---|---|---|---|---|
| **ui-ux-pro-max** | `.agents/skills/ui-ux-pro-max/SKILL.md` (31,037 B, MIT `LICENSE`) | `scripts/` (6 `.py` stdlib-only), `data/` (17 CSV/JSON + `stacks/`). Trên macOS có `python3 3.15.2`, không cần pip ngoài | **AN TOÀN:** Không thực thi `search.py` hay script Python nào; chỉ đọc tài liệu/CSV. Lưu ý xung đột rule: `SKILL.md` mặc định Phosphor/Heroicons, BrewPOS bắt buộc **Lucide SVG** | **Supporting:** `BP-00`, `BP-12`; **Primary:** `BP-03..07`, `BP-21..24`, `BP-26`, `BP-29`, `BP-30`, `BP-32` |
| **frontend-design** | `.agents/skills/frontend-design/SKILL.md` (9,390 B, Apache-2.0 `LICENSE.txt`) | Chỉ gồm `SKILL.md` + `LICENSE.txt`; **0 dependency runtime** | **AN TOÀN:** Tài liệu hướng dẫn thuần túy. Lưu ý: hướng dẫn chọn palette/font tự do phải nhường quyền cho token BrewPOS đã duyệt | **Primary/Supporting:** `BP-00..07`, `BP-09`, `BP-10`, `BP-12`, `BP-13`, `BP-19..26`, `BP-28..30`, `BP-32` |
| **impeccable** | `.agents/skills/impeccable/SKILL.md` (12,833 B, v`4.12.0`, `scripts/VERSION` = `0.1.32`, Apache-2.0) | `reference/` (45 `.md` + `degraded/`), `scripts/` (`impeccable`, `impeccable.cmd`, `engine-checksums.txt`, `live-browser*.js`) | **AN TOÀN:** Không có binary `.exe`/native đã tải về; `.agents/hooks.json` **ABSENT**; `.impeccable/config.json` giữ `"telemetry": false`; không chạy launcher | **Primary/Supporting:** `BP-00`, `BP-03..07`, `BP-14`, `BP-21..26`, `BP-28..30`, `BP-32` |
| **web-design-guidelines** | `.agents/skills/web-design-guidelines/SKILL.md` (2,077 B, v`1.1.0`, author `vercel`) | `references/command.md` (8,055 B); **0 dependency runtime** | **AN TOÀN:** Đã xác minh SHA-256 `references/command.md` = `d246b026f4f29b5823a9cc857f9edf3d2507002e055e32040cadeaf3b38e0234` (khớp tuyệt đối snapshot gốc). Không fetch từ mạng | **Primary/Supporting:** `BP-00..07`, `BP-09..14`, `BP-19..26`, `BP-28..32` |

- **Các bước thuần nghiệp vụ tài chính/DB/Cloud (`BP-08`, `BP-15..18`, `BP-27`):** Theo `docs/SKILL_ROUTING_MATRIX.md`, không dùng 4 UI skills này mà dùng kỹ thuật Rust/SQLite/Cloudflare và test P0 gốc.

---

## 10. Các Vấn đề Cần Xử lý theo Lộ trình

### Trước `BP-01` (Chuẩn bị tài liệu phạm vi & quyết định)
- **Không có rào cản công cụ (0 toolchain blockers):** `BP-01` chỉ tạo tài liệu nghiệp vụ (`REQUIREMENTS.md`, `DOMAIN_RULES.md`, `DECISIONS.md`).
- **Việc cần quyết định từ chủ dự án:**
  1. Nghiệm thu `BP-00` (`DUYET BP-00` hoặc `SUA BP-00: ...`).
  2. Xem xét [docs/AGENTS_MERGE_PROPOSAL.md](AGENTS_MERGE_PROPOSAL.md) để quyết định cách hợp nhất `AGENTS_MERGE_ADDENDUM.md` vào `AGENTS.md` gốc (chủ yếu làm rõ 4 điểm lệch quy tắc giữa baseline macOS/V3 và tài liệu gốc).

### Trước `BP-02` (Khởi tạo repo Tauri 2 + React + TS + Vite)
1. **Cài Rust & Cargo (`rustup`):** Bắt buộc để chạy `cargo check`, `cargo test` và backend Tauri 2.
2. **Quyết định khởi tạo Git & `.gitignore`:** Để theo dõi diff, commit revision cho log kiểm thử và tránh lọt file DB/build/secrets.
3. **Chốt Package Manager & Phiên bản Node:** Chọn `npm` (sẵn có `11.20.0`) hoặc cài `pnpm`; kiểm tra tương thích `node v26.13.0` vs Node LTS (`v20`/`v22`).
4. **Chốt chiến lược build & kiểm thử Windows:** Máy Windows thật / VM / CI `windows-latest`.

### Trước `BP-16` (Phase 3 — Cloudflare Workers + D1)
- Cài đặt và xác thực `wrangler` (dev local, không deploy production khi chưa được duyệt).

### Trước Nghiệm thu Windows / Go-Live (`BP-14`, `BP-31`, `BP-32`)
- Chạy kiểm chứng thực tế trên máy Windows mục tiêu: `TC-BP00-02` (phần Windows toolchain), `TC-BP02-01`, WebView2 Runtime, DPI scaling (`100%/125%/150%`), máy in nhiệt 58/80mm và bộ cài đặt Windows.
