# BrewPOS V1 - Antigravity Rules (AGENTS.md)

## Product
Single coffee shop, Windows cashier POS (Tauri 2 + Rust + React + SQLite), remote responsive Admin, Cloudflare Workers + D1 on the Free tier where practical. Cloudflare R2 is optional. Staff and Admin only. No licensing, SaaS, multi-tenant, inventory ERP or automated bank confirmation in V1.

All user-facing application text and acceptance reports should be in Vietnamese. Code identifiers may be English.

## Absolute execution gate
- Read `docs/ROADMAP.md`, `docs/PROGRESS.md`, `docs/ACCEPTANCE_TEMPLATE.md`, `docs/TEST_STRATEGY.md`, `docs/TEST_MATRIX.md`, and the active `docs/testcases/PHASE_N.md` before working.
- Execute ONLY the explicitly authorized step ID `BP-NN`.
- NEVER begin the next step automatically, even if tests pass.
- End every step with status `AWAITING_OWNER_ACCEPTANCE`, not `APPROVED`.
- When the owner sends `DUYET BP-NN` (or the same command with accents), update docs/PROGRESS.md to APPROVED and STOP; do not start another step.
- When owner sends `SUA BP-NN: ...`, fix ONLY that step, rerun tests and request acceptance again.
- Start a new step only on an explicit `BAT DAU BP-NN` command (accents optional) and only if its predecessor is APPROVED.
- If a predecessor is missing, report the blocker, do not skip it.
- If you encounter unexpected files or user work, preserve and audit it before editing.

## Deliverable contract
Every step must end with:
1. Scope delivered, including known omissions.
2. Files created/changed.
3. The required `TC-BPNN-XX` test cases from the active Phase catalog, exact tests/commands actually run, actual PASS/FAIL/BLOCKED/UNVERIFIED, and reproducible evidence.
4. Manual owner acceptance instructions for Windows.
5. Risks, bugs and environment blockers.
6. Evidence paths (screenshots/logs/relevant git commit if any).
7. Current step status AWAITING_OWNER_ACCEPTANCE; no next step execution.
Use `docs/ACCEPTANCE_TEMPLATE.md` and maintain `docs/PROGRESS.md`.

## Financial safeguards
- All money in integer VND, never floating-point money.
- No fake paid/committed transaction. Demo UI must be labeled DEMO.
- SQLite durable transaction first; order, payment, immutable ledger and outbox commit together.
- Unique event IDs + DB uniqueness + payload comparison protect idempotency.
- Append-only money events; refunds are compensating events; never delete paid ledger entries.
- No payment success before committed storage; printing or retry never creates a duplicate payment.
- POS cash operation must not require Internet or Cloudflare availability.
- Report Cloud figures as possibly stale whenever local events are unacknowledged.
- Transfers are NOT confirmed merely because a QR code is displayed.

## Security and safety
- Do not run destructive commands, wipe/reset a database, deploy production, push git changes, change DNS/billing or import real customer data without explicit authorization.
- Never request raw Cloudflare API credentials in chat, print secrets or commit secrets.
- Inspect the installed skills, follow relevant skill instructions, but do not install or execute untrusted scripts without review.
- Do not claim hardware tests (Windows, thermal printer, UPS, disk failure) passed unless actually tested. Use UNVERIFIED otherwise.
- Prefer simple changes within the active step; no speculative features outside roadmap.
- Use local/dev Cloudflare environments until explicitly authorized to deploy.

## Evidence and traceability
- Add tests appropriate to each step, prioritize financial and recovery tests.
- Update `docs/PROGRESS.md` only with verified facts and actual paths.
- If a step fails, leave it AWAITING_FIX or BLOCKED and STOP.
- Do not use a passing build as evidence that financial workflows or backup are production-safe.
- Do not authorize real-money go-live before explicit BP-32 acceptance.

## Acceptance test-case policy (V2)
- Consult the exact test catalog for the authorized step; do not run, modify or claim tests from later steps.
- Use `docs/TEST_EXECUTION_TEMPLATE.md` to record test IDs, preconditions, execution steps, expected/actual result, environment and evidence.
- A newly written test with no observed execution stays NOT_RUN, not PASS.
- P0 FAIL blocks the step. P0 BLOCKED/UNVERIFIED must be reported explicitly and never treated as proof of financial safety.
- A step report must include a test-case result table. A phase milestone is reviewed separately; do not auto-approve it.
- No production deployment, live customer financial operations or irreversible writes as tests without explicit owner authorization.
