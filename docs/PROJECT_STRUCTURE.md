# BrewPOS V1 — Cấu trúc Repository (`PROJECT_STRUCTURE.md`)

- **Phiên bản tài liệu:** `1.0 (BP-02)`
- **Cập nhật:** `2026-11-30 (+07:00)`

---

## 1. Sơ đồ Thư mục Hiện tại (`BP-02`)

```text
quanLyCofffee/
├── .agents/
│   └── skills/                     # 4 Agent Skills (ui-ux-pro-max, frontend-design, impeccable, web-design-guidelines)
├── .github/
│   └── workflows/
│       └── windows-ci.yml          # Workflow GitHub Actions kiểm tra build Windows x64 (chưa chạy từ xa)
├── .impeccable/
│   └── config.json                 # telemetry: false (được bảo toàn)
├── .gitignore                      # Loại trừ node_modules, target, dist, SQLite DB, backups, .env, secrets
├── AGENTS.md                       # Quy chuẩn gốc của dự án (được bảo toàn)
├── DESIGN_SYSTEM.md                # Hệ thống thiết kế BrewPOS (được bảo toàn)
├── UI_GUIDELINES.md                # Hướng dẫn UI/UX POS & Admin (được bảo toàn)
├── README.md                       # Tài liệu giới thiệu & liên kết nhanh
├── package.json                    # Scripts điều phối tiện lợi ở root (ủy quyền về apps/pos-desktop)
├── design-system/
│   ├── tokens.json                 # Design Tokens W3C DTCG (được bảo toàn)
│   └── tokens.css                  # 148 biến CSS chuẩn (được import trực tiếp từ App.css)
├── packages/
│   └── shared/                     # Types & metadata dùng chung (APP_METADATA)
│       ├── package.json
│       ├── tsconfig.json
│       └── src/index.ts
├── apps/
│   └── pos-desktop/                # BrewPOS Terminal (Tauri 2 + React + TypeScript + Vite + Rust)
│       ├── package.json
│       ├── package-lock.json
│       ├── index.html
│       ├── eslint.config.js
│       ├── tsconfig.json
│       ├── tsconfig.node.json
│       ├── vite.config.ts
│       ├── vitest.config.ts
│       ├── src/
│       │   ├── main.tsx
│       │   ├── App.tsx             # Màn hình bootstrap Development Build tối giản
│       │   ├── App.css             # Import trực tiếp ../../../design-system/tokens.css
│       │   ├── vite-env.d.ts
│       │   ├── App.test.tsx        # Unit smoke test (Vitest + Testing Library)
│       │   └── test/setup.ts
│       └── src-tauri/
│           ├── Cargo.toml          # Rust crate brewpos-terminal (Tauri 2)
│           ├── Cargo.lock
│           ├── build.rs
│           ├── tauri.conf.json     # Cấu hình cửa sổ BrewPOS Terminal, identifier com.brewpos.terminal, CSP
│           ├── capabilities/
│           │   └── default.json    # Quyền tối thiểu: chỉ core:default cho window main
│           ├── icons/              # Icon desktop (.icns, .ico, .png, Store logos)
│           └── src/
│               ├── main.rs
│               └── lib.rs          # Command get_app_info + Rust unit test
└── docs/
    ├── PROGRESS.md                 # Theo dõi tiến độ 33 bước BP-00..BP-32
    ├── ROADMAP.md                  # Lộ trình 7 Phase
    ├── REQUIREMENTS.md             # Đặc tả BP-01
    ├── BUSINESS_RULES.md           # Quy tắc tài chính & nghiệp vụ BP-01
    ├── DOMAIN_RULES.md             # Tóm tắt bất biến miền BP-01
    ├── ARCHITECTURE.md             # Kiến trúc kỹ thuật BP-01
    ├── SECURITY_MODEL.md           # Mô hình bảo mật BP-01
    ├── PAYMENT_FLOW.md             # Luồng Cash/QR & Provider Adapter BP-01
    ├── PRINTING_ARCHITECTURE.md    # Hàng đợi in & layout bill BP-01
    ├── DECISIONS.md                # Nhật ký ADR (LOCKED & PENDING_OWNER_DECISION)
    ├── PAYMENT_TEST_PROPOSAL.md    # Đề xuất 19 TC thanh toán/in (PROPOSED)
    ├── SETUP_GUIDE.md              # Hướng dẫn cài đặt & chạy (BP-02)
    ├── DEVELOPMENT_ENVIRONMENT.md  # Chi tiết công cụ & phiên bản thực tế (BP-02)
    ├── PROJECT_STRUCTURE.md        # Tài liệu này (BP-02)
    ├── test-results/               # Nhật ký chạy test theo bước (BP-00, BP-01, BP-02)
    ├── acceptance/                 # Báo cáo nghiệm thu theo bước (BP-00, BP-01, BP-02)
    ├── testcases/                  # 100 Test Cases chính thức theo Phase 0..6
    └── prompts/                    # Bộ prompt theo Phase & từng BP-00..BP-32
```

---

## 2. Cấu trúc Dự kiến cho các Giai đoạn Sau (Chưa tạo ở `BP-02`)

Theo đặc tả đã duyệt ở `BP-01`, các thư mục sau sẽ được bổ sung dần ở các phase tương ứng khi được chủ dự án cấp quyền:
- `apps/pos-desktop/src-tauri/src/` (Phase 2 — `BP-08..BP-15`): Modules SQLite migrations, repositories, payment service, shift service, print queue worker, backup service.
- `apps/cloud-api/` (Phase 3 — `BP-16..BP-20`): Cloudflare Workers + D1 schema/migrations + Payment Provider Adapter + webhook endpoints.
- `apps/admin-web/` (Phase 4 — `BP-21..BP-26`): BrewPOS Manager responsive web dashboard.
