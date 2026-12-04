# BrewPOS V1 - Acceptance-Gated Roadmap

33 individually accepted steps, strictly ordered. Each step is independent enough to review before the next. The owner is the final acceptance authority.

**Workflow:** `BAT DAU BP-NN` -> implementation and tests -> `AWAITING_OWNER_ACCEPTANCE` -> owner tests -> `DUYET BP-NN` or `SUA BP-NN: feedback`. Approval does not authorize the following step.

**No real-money go-live before BP-32 signoff.** UI demos and automated test results are not evidence of operational safety.

**Test case catalog:** `docs/TEST_STRATEGY.md` + `docs/TEST_MATRIX.md` + `docs/testcases/PHASE_0.md`..`PHASE_6.md`. Every step must execute and report its own test case IDs before handoff; do not claim success for unrun tests.


## Phase 0 - Preparation

### BP-00 - Workspace and skill audit
- **Deliverable:** Inventory repo, git status, Windows toolchain, Node, Rust, Tauri prerequisites, installed .agents/skills and each SKILL.md. Create docs/ENVIRONMENT_AUDIT.md.
- **Acceptance:** No application source changes. Report actual command results and blockers, not guessed availability. User can read an explicit PASS/BLOCKED table.
- **Required test cases:** TC-BP00-01, TC-BP00-02, TC-BP00-03, TC-BP00-04 (see `docs/testcases/PHASE_0.md`); report actual results, never assume PASS.
- **Required handoff:** changed files, actual test commands/results, Windows manual steps, known limitations, evidence links/paths, and status.

### BP-01 - MVP scope and acceptance contract
- **Deliverable:** Create docs/REQUIREMENTS.md, docs/DOMAIN_RULES.md, docs/DECISIONS.md. Lock single-store scope, Staff/Admin roles, order states, VND integer rules and offline constraints.
- **Acceptance:** Requirements cover cash, transfer verification, cancel/refund, shifts, timezone, offline limitations, in-scope/out-of-scope. No code changes.
- **Required test cases:** TC-BP01-01, TC-BP01-02, TC-BP01-03 (see `docs/testcases/PHASE_0.md`); report actual results, never assume PASS.
- **Required handoff:** changed files, actual test commands/results, Windows manual steps, known limitations, evidence links/paths, and status.

### BP-02 - Initialize Windows desktop repository
- **Deliverable:** Initialize Tauri 2 + React + TS + Vite and monorepo folders; add scripts, lint and starter tests.
- **Acceptance:** A real Windows dev run shows a blank application; lint/typecheck and a minimal test pass. Report if native Windows build is not testable in the agent environment.
- **Required test cases:** TC-BP02-01, TC-BP02-02, TC-BP02-03 (see `docs/testcases/PHASE_0.md`); report actual results, never assume PASS.
- **Required handoff:** changed files, actual test commands/results, Windows manual steps, known limitations, evidence links/paths, and status.

## Phase 1 - POS interface (demo data only)

### BP-03 - Design tokens and UI primitives
- **Deliverable:** Theme, typography, buttons, inputs, dialog, status badges, spacing and responsive rules.
- **Acceptance:** Demo of components; Vietnamese diacritics display; keyboard focus visible; no clipped controls.
- **Required test cases:** TC-BP03-01, TC-BP03-02, TC-BP03-03 (see `docs/testcases/PHASE_1.md`); report actual results, never assume PASS.
- **Required handoff:** changed files, actual test commands/results, Windows manual steps, known limitations, evidence links/paths, and status.

### BP-04 - Three-column POS shell
- **Deliverable:** Categories, product area, order panel, header and system status using demo data.
- **Acceptance:** At 1366x768 and typical DPI settings, main controls are accessible; no text overlaps; screenshot evidence.
- **Required test cases:** TC-BP04-01, TC-BP04-02, TC-BP04-03 (see `docs/testcases/PHASE_1.md`); report actual results, never assume PASS.
- **Required handoff:** changed files, actual test commands/results, Windows manual steps, known limitations, evidence links/paths, and status.

### BP-05 - Menu and search UI
- **Deliverable:** Demo catalog, inline search, category filter, sold-out treatment and empty states.
- **Acceptance:** Search, filters, sold-out state and no-result behavior work without backend; clearly labeled DEMO.
- **Required test cases:** TC-BP05-01, TC-BP05-02, TC-BP05-03 (see `docs/testcases/PHASE_1.md`); report actual results, never assume PASS.
- **Required handoff:** changed files, actual test commands/results, Windows manual steps, known limitations, evidence links/paths, and status.

### BP-06 - Modifiers and deterministic cart math
- **Deliverable:** Sizes, add-ons, notes, quantity controls, integer-VND totals as pure domain functions.
- **Acceptance:** Unit tests for quantity, modifiers, discount constraints, total calculations, removal and cart reset pass.
- **Required test cases:** TC-BP06-01, TC-BP06-02, TC-BP06-03 (see `docs/testcases/PHASE_1.md`); report actual results, never assume PASS.
- **Required handoff:** changed files, actual test commands/results, Windows manual steps, known limitations, evidence links/paths, and status.

### BP-07 - Checkout presentation (NOT real payment)
- **Deliverable:** Cash checkout UI, tender/change calculation, visible demo badge and payment states.
- **Acceptance:** No real PAID record or receipt is generated; invalid tender/duplicate clicks are handled; screenshots and UI tests.
- **Required test cases:** TC-BP07-01, TC-BP07-02, TC-BP07-03 (see `docs/testcases/PHASE_1.md`); report actual results, never assume PASS.
- **Required handoff:** changed files, actual test commands/results, Windows manual steps, known limitations, evidence links/paths, and status.

## Phase 2 - Offline financial POS

### BP-08 - SQLite migrations and storage boundary
- **Deliverable:** Local SQLite schema, migrations, repository layer, WAL, FULL synchronous and DB integrity diagnostics via Rust.
- **Acceptance:** Migration runs twice safely; data survives application restart; foreign keys and constraints tested.
- **Required test cases:** TC-BP08-01, TC-BP08-02, TC-BP08-03 (see `docs/testcases/PHASE_2.md`); report actual results, never assume PASS.
- **Required handoff:** changed files, actual test commands/results, Windows manual steps, known limitations, evidence links/paths, and status.

### BP-09 - Persisted product catalog
- **Deliverable:** Replace demo menu source with SQLite catalog and initial seed only on new database.
- **Acceptance:** Edits and additions persist across restarts; seed never resets production-like existing data.
- **Required test cases:** TC-BP09-01, TC-BP09-02, TC-BP09-03 (see `docs/testcases/PHASE_2.md`); report actual results, never assume PASS.
- **Required handoff:** changed files, actual test commands/results, Windows manual steps, known limitations, evidence links/paths, and status.

### BP-10 - Draft and open orders
- **Deliverable:** Create, edit, save and reopen local draft/open orders; snapshot item prices and modifiers.
- **Acceptance:** Restart app with an open order and recover it unchanged; legal state transitions tested.
- **Required test cases:** TC-BP10-01, TC-BP10-02, TC-BP10-03 (see `docs/testcases/PHASE_2.md`); report actual results, never assume PASS.
- **Required handoff:** changed files, actual test commands/results, Windows manual steps, known limitations, evidence links/paths, and status.

### BP-11 - Atomic cash payment and immutable event ledger
- **Deliverable:** Rust service saves order, payment, ledger event and durable sync_outbox in one SQLite transaction.
- **Acceptance:** Commit failure never reports success; double click does not duplicate payment; event remains after restart; integer totals reconcile.
- **Required test cases:** TC-BP11-01, TC-BP11-02, TC-BP11-03 (see `docs/testcases/PHASE_2.md`); report actual results, never assume PASS.
- **Required handoff:** changed files, actual test commands/results, Windows manual steps, known limitations, evidence links/paths, and status.

### BP-12 - Cash shift opening and reconciliation
- **Deliverable:** Open/close shift, float, expected cash, counted cash, difference and immutable cash movement events.
- **Acceptance:** Test calculation with sale, correction/refund and cash-in/out; mismatches shown explicitly rather than hidden.
- **Required test cases:** TC-BP12-01, TC-BP12-02, TC-BP12-03 (see `docs/testcases/PHASE_2.md`); report actual results, never assume PASS.
- **Required handoff:** changed files, actual test commands/results, Windows manual steps, known limitations, evidence links/paths, and status.

### BP-13 - Offline staff access and authorization
- **Deliverable:** Staff login/PIN policy, local roles, session lock, admin privilege separation and Tauri capability restrictions.
- **Acceptance:** Staff cannot change prices, financial history or admin-only settings; no raw SQL exposed to webview.
- **Required test cases:** TC-BP13-01, TC-BP13-02, TC-BP13-03 (see `docs/testcases/PHASE_2.md`); report actual results, never assume PASS.
- **Required handoff:** changed files, actual test commands/results, Windows manual steps, known limitations, evidence links/paths, and status.

### BP-14 - Windows receipt printing adapter
- **Deliverable:** Printer detection, 58/80mm printable receipt, preview, print test, reprint and graceful failures.
- **Acceptance:** On an available printer run real test; otherwise mark printer verification UNVERIFIED and show preview/fallback. Reprint creates no new sale.
- **Required test cases:** TC-BP14-01, TC-BP14-02, TC-BP14-03 (see `docs/testcases/PHASE_2.md`); report actual results, never assume PASS.
- **Required handoff:** changed files, actual test commands/results, Windows manual steps, known limitations, evidence links/paths, and status.

### BP-15 - Local financial fault-injection tests
- **Deliverable:** Crash/restart, disk-full/error, repeated clicks, outbox consistency, corruption detection and reconciliation tests.
- **Acceptance:** Automated evidence for failures; no order marked paid without committed ledger. Any critical failing test blocks next step.
- **Required test cases:** TC-BP15-01, TC-BP15-02, TC-BP15-03 (see `docs/testcases/PHASE_2.md`); report actual results, never assume PASS.
- **Required handoff:** changed files, actual test commands/results, Windows manual steps, known limitations, evidence links/paths, and status.

## Phase 3 - Cloudflare Free sync

### BP-16 - Workers + D1 development skeleton
- **Deliverable:** Local Wrangler Worker, versioned API, D1 schema and migrations, health endpoint; no production deployment.
- **Acceptance:** Smoke tests run in development; schema constraints checked; no secrets in git.
- **Required test cases:** TC-BP16-01, TC-BP16-02, TC-BP16-03 (see `docs/testcases/PHASE_3.md`); report actual results, never assume PASS.
- **Required handoff:** changed files, actual test commands/results, Windows manual steps, known limitations, evidence links/paths, and status.

### BP-17 - Admin/device authentication API
- **Deliverable:** Authenticated POS device and Admin APIs, least-privilege authorization, token rotation and denial paths.
- **Acceptance:** 401/403 and revoked/expired credentials tested; device A cannot impersonate another device; no DIY cryptography.
- **Required test cases:** TC-BP17-01, TC-BP17-02, TC-BP17-03 (see `docs/testcases/PHASE_3.md`); report actual results, never assume PASS.
- **Required handoff:** changed files, actual test commands/results, Windows manual steps, known limitations, evidence links/paths, and status.

### BP-18 - Idempotent push sync with ACK handling
- **Deliverable:** Outbox batch protocol, event ID uniqueness, payload hash conflict handling, retry/backoff and durable ACK state.
- **Acceptance:** The same event sent repeatedly creates one ledger effect; lost ACK retry passes; unresolved conflicts do not silently overwrite.
- **Required test cases:** TC-BP18-01, TC-BP18-02, TC-BP18-03 (see `docs/testcases/PHASE_3.md`); report actual results, never assume PASS.
- **Required handoff:** changed files, actual test commands/results, Windows manual steps, known limitations, evidence links/paths, and status.

### BP-19 - Menu/config pull with revisions
- **Deliverable:** Local cache of Cloud menu versions, safe download and local update policy.
- **Acceptance:** Offline orders retain sold price snapshots after Admin changes; app can run without config endpoint.
- **Required test cases:** TC-BP19-01, TC-BP19-02, TC-BP19-03 (see `docs/testcases/PHASE_3.md`); report actual results, never assume PASS.
- **Required handoff:** changed files, actual test commands/results, Windows manual steps, known limitations, evidence links/paths, and status.

### BP-20 - Cloud failure and 1000-event reconciliation
- **Deliverable:** Controlled offline, intermittent network, API outage, timeout, restart and 1000 synthetic events scenario.
- **Acceptance:** Local count and Cloud accepted event count reconcile; pending queues survive restart; dashboard is flagged stale when relevant.
- **Required test cases:** TC-BP20-01, TC-BP20-02, TC-BP20-03 (see `docs/testcases/PHASE_3.md`); report actual results, never assume PASS.
- **Required handoff:** changed files, actual test commands/results, Windows manual steps, known limitations, evidence links/paths, and status.

## Phase 4 - Admin web

### BP-21 - Admin login and responsive shell
- **Deliverable:** React Admin web with authenticated navigation, responsive layout and real API session.
- **Acceptance:** Login/logout works; unauthorized user blocked; mobile width screenshots without clipping.
- **Required test cases:** TC-BP21-01, TC-BP21-02, TC-BP21-03 (see `docs/testcases/PHASE_4.md`); report actual results, never assume PASS.
- **Required handoff:** changed files, actual test commands/results, Windows manual steps, known limitations, evidence links/paths, and status.

### BP-22 - Menu administration
- **Deliverable:** Create/edit/hide product, price, category and variant; persisted in D1 with revision.
- **Acceptance:** Admin change reaches POS after sync; old paid orders keep historic price; Staff cannot edit.
- **Required test cases:** TC-BP22-01, TC-BP22-02, TC-BP22-03 (see `docs/testcases/PHASE_4.md`); report actual results, never assume PASS.
- **Required handoff:** changed files, actual test commands/results, Windows manual steps, known limitations, evidence links/paths, and status.

### BP-23 - Revenue dashboard from ledger
- **Deliverable:** Today/week/month revenue, paid/refunded/confirmed transfers, count and last-sync timestamp.
- **Acceptance:** Known test fixture reconciles to ledger; Asia/Ho_Chi_Minh date boundaries verified; stale-data warning appears.
- **Required test cases:** TC-BP23-01, TC-BP23-02, TC-BP23-03 (see `docs/testcases/PHASE_4.md`); report actual results, never assume PASS.
- **Required handoff:** changed files, actual test commands/results, Windows manual steps, known limitations, evidence links/paths, and status.

### BP-24 - Order history and detail
- **Deliverable:** Search, date/status filter, order detail and cross-check payment events.
- **Acceptance:** Filters use true backend data and pagination; order details equal POS snapshots.
- **Required test cases:** TC-BP24-01, TC-BP24-02, TC-BP24-03 (see `docs/testcases/PHASE_4.md`); report actual results, never assume PASS.
- **Required handoff:** changed files, actual test commands/results, Windows manual steps, known limitations, evidence links/paths, and status.

### BP-25 - Cancel/refund authorization and audit
- **Deliverable:** Admin-approved cancellation/refund where valid, new compensating ledger events and audit trail.
- **Acceptance:** No deleting paid money events; repeated refund request cannot over-refund; Staff denied; refunds reflected in reports.
- **Required test cases:** TC-BP25-01, TC-BP25-02, TC-BP25-03 (see `docs/testcases/PHASE_4.md`); report actual results, never assume PASS.
- **Required handoff:** changed files, actual test commands/results, Windows manual steps, known limitations, evidence links/paths, and status.

### BP-26 - Reports and exports
- **Deliverable:** Reports by date range/payment method/shift, CSV and PDF export with data freshness indicators.
- **Acceptance:** Totals match ledger on chosen date range; exports open correctly; reports disclose unsynced POS data.
- **Required test cases:** TC-BP26-01, TC-BP26-02, TC-BP26-03 (see `docs/testcases/PHASE_4.md`); report actual results, never assume PASS.
- **Required handoff:** changed files, actual test commands/results, Windows manual steps, known limitations, evidence links/paths, and status.

## Phase 5 - Backup and recovery

### BP-27 - Local SQLite backup scheduler
- **Deliverable:** SQLite Online Backup API, retention, checksums, user-chosen second physical drive and backup health.
- **Acceptance:** Restore test artifact can be opened; failed destination/low disk triggers alert; do not call same-disk copy disaster recovery.
- **Required test cases:** TC-BP27-01, TC-BP27-02, TC-BP27-03 (see `docs/testcases/PHASE_5.md`); report actual results, never assume PASS.
- **Required handoff:** changed files, actual test commands/results, Windows manual steps, known limitations, evidence links/paths, and status.

### BP-28 - Guided restore and anti-overwrite checks
- **Deliverable:** Restore on separate database, integrity validation, recovery notes, pending-events review and reconciliation.
- **Acceptance:** Full test on disposable environment succeeds without overriding newer events; failure recovery steps documented.
- **Required test cases:** TC-BP28-01, TC-BP28-02, TC-BP28-03 (see `docs/testcases/PHASE_5.md`); report actual results, never assume PASS.
- **Required handoff:** changed files, actual test commands/results, Windows manual steps, known limitations, evidence links/paths, and status.

### BP-29 - Optional R2 backup and health center
- **Deliverable:** Only if owner configures R2: backup/cloud status, verification, alerts and Free-tier usage guidance.
- **Acceptance:** POS stays functional without R2; failures surfaced; do not claim R2 has an independent off-provider copy.
- **Required test cases:** TC-BP29-01, TC-BP29-02, TC-BP29-03 (see `docs/testcases/PHASE_5.md`); report actual results, never assume PASS.
- **Required handoff:** changed files, actual test commands/results, Windows manual steps, known limitations, evidence links/paths, and status.

## Phase 6 - Final hardening and pilot

### BP-30 - Security, quality and financial audit
- **Deliverable:** Static checks, secrets scan, role/API testing, dependency review, financial and resilience test inventory.
- **Acceptance:** No known critical financial/security failure; reports include actual commands and remaining risks.
- **Required test cases:** TC-BP30-01, TC-BP30-02, TC-BP30-03 (see `docs/testcases/PHASE_6.md`); report actual results, never assume PASS.
- **Required handoff:** changed files, actual test commands/results, Windows manual steps, known limitations, evidence links/paths, and status.

### BP-31 - Windows installer and update safety
- **Deliverable:** Signed-update-ready Tauri build, release checklist, DB migration precautions and rollback documentation.
- **Acceptance:** On Windows installer installs, launches, restarts and preserves real test database; no forced update during payment.
- **Required test cases:** TC-BP31-01, TC-BP31-02, TC-BP31-03 (see `docs/testcases/PHASE_6.md`); report actual results, never assume PASS.
- **Required handoff:** changed files, actual test commands/results, Windows manual steps, known limitations, evidence links/paths, and status.

### BP-32 - Controlled single-store pilot and signoff
- **Deliverable:** Operator guide, day-end reconciliation exercise, printer/money/backup drills and go-live checklist.
- **Acceptance:** Owner approves end-to-end cash sale, shift reconciliation, outage/recovery, backup restore and Admin freshness. Production use only after explicit signoff.
- **Required test cases:** TC-BP32-01, TC-BP32-02, TC-BP32-03 (see `docs/testcases/PHASE_6.md`); report actual results, never assume PASS.
- **Required handoff:** changed files, actual test commands/results, Windows manual steps, known limitations, evidence links/paths, and status.

## Phase-level testing acceptance

Before accepting the last BP in a phase, read its `docs/testcases/PHASE_N.md`, run all relevant P0 tests (or clearly record genuine BLOCKED/UNVERIFIED constraints), reconcile actual results, and request separate owner acceptance. A phase is never automatically approved merely because the last step passes. See `docs/TEST_STRATEGY.md`.


## V3: phase and step prompt routing

- Phase kickoff files: `docs/prompts/PHASE_0.md` through `docs/prompts/PHASE_6.md`; each authorizes only the first step of its phase.
- Exact single-step prompts: `docs/prompts/steps/BP-00.md` through `BP-32.md`.
- Four reported installed skills and primary/supporting assignments: `docs/SKILL_ROUTING_MATRIX.md`.
- Approved UI assets and no-overwrite policy: `docs/UI_BASELINE_INTEGRATION.md`.
- User's existing root `AGENTS.md` is authoritative; merge `docs/antigravity/AGENTS_MERGE_ADDENDUM.md` into it manually with a diff, not by file replacement.
- Existing 100 test-case IDs, P0/P1 priorities and 33-step approval gates are unchanged.
