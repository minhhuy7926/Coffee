# BrewPOS Antigravity Acceptance Pack V3

**Scope:** BrewPOS single-store MVP, Windows POS offline-first (Tauri + Rust + SQLite), Cloudflare Workers + D1 (Free-tier-minded) and Admin responsive web. NOT SaaS or multi-tenant.

**Updated from existing V2:** 7 phases; 33 step IDs BP-00..BP-32; original 100 test cases (88 P0/12 P1) preserved; now includes 7 phase prompts, 33 single-step prompts and a per-step skill usage matrix for the **four specific skills the owner reported installed**.

## Your existing workspace MUST be preserved

The owner reports existing custom files in `E:\quanLyCofffee`: `AGENTS.md`, `DESIGN_SYSTEM.md`, `UI_GUIDELINES.md`, `tokens.json`, `tokens.css`, and four installed skills in `.agents/skills/`. These files are NOT included as replacement content, because their exact bytes were not supplied. The V3 archive intentionally does not contain a root `AGENTS.md` or `docs/PROGRESS.md`; it includes only a `docs/PROGRESS_TEMPLATE.md` for clean projects. NEVER unzip over or regenerate user-authored assets without a reviewed diff and explicit approval.

## Setup

1. Extract into the BrewPOS workspace after reviewing zip file names. Overlapping roadmaps and test policies from V2 should be merged with a diff if the workspace contains edits.
2. Read `docs/PROMPT_USAGE_GUIDE.md` and `docs/SKILL_ROUTING_MATRIX.md`.
3. Merge `docs/antigravity/AGENTS_MERGE_ADDENDUM.md` into **your existing** root `AGENTS.md`, rather than replacing it.
4. Preserve any existing `docs/PROGRESS.md`; if absent, copy the supplied `docs/PROGRESS_TEMPLATE.md` to `docs/PROGRESS.md`.
5. To get the current state without starting work, use `PROMPT_CONTINUE.md`. To begin BP-00 only, use `PROMPT_START.md`. For all further work use `docs/prompts/steps/BP-NN.md`.

## Skill safety

- UI/UX Pro Max: reference-only unless real Python 3 is verified and script execution approved.
- Frontend Design: SKILL.md reference guidance only.
- Impeccable v4.12.0: reference-only; do not execute `scripts/impeccable.cmd`, downloaded `.exe`, or enable automation hooks. Keep telemetry disabled.
- Web Design Guidelines: local reviewed SKILL.md/command.md snapshot; no remote fetch/commands.
- Use only skills relevant to the active step. None of these four substitutes for database, Rust, Cloudflare or security testing.

## Acceptance

Every step must stop at AWAITING_OWNER_ACCEPTANCE. The owner's `DUYET BP-NN` approves only that step; the next step requires a separate `BAT DAU BP-MM` command. Unrun test cases remain NOT_RUN/UNVERIFIED. No real-money release until BP-32 explicit owner signoff.

## BP-02 Foundation Quickstart (`MACOS_DEV` → `WINDOWS_CI` → `WINDOWS_REAL`)

- **Ứng dụng desktop:** `apps/pos-desktop/` (Tauri 2 + React 19 + TypeScript + Vite + Rust)
- **Gói chia sẻ:** `packages/shared/` (`@brewpos/shared`)
- **Thiết kế tập trung:** `design-system/tokens.css` & `design-system/tokens.json` (được import trực tiếp)
- **Hướng dẫn cài đặt & chạy:** Xem [`docs/SETUP_GUIDE.md`](docs/SETUP_GUIDE.md), [`docs/DEVELOPMENT_ENVIRONMENT.md`](docs/DEVELOPMENT_ENVIRONMENT.md) và [`docs/PROJECT_STRUCTURE.md`](docs/PROJECT_STRUCTURE.md).
- **Bộ cài cho khách Windows:** Xem [`docs/WINDOWS_CUSTOMER_DISTRIBUTION.md`](docs/WINDOWS_CUSTOMER_DISTRIBUTION.md) và [`docs/CUSTOMER_INSTALL_WINDOWS.md`](docs/CUSTOMER_INSTALL_WINDOWS.md). Chưa có bản phát hành chính thức để tải.
- **Lệnh nhanh (từ thư mục gốc):**
  - `npm --prefix apps/pos-desktop install`
  - `npm run lint && npm run typecheck && npm run test && npm run build`
  - `npm run tauri:dev` *(yêu cầu Rust/Cargo đã cài và nằm trong `PATH`)*
