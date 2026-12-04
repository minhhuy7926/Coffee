# Merge these rules into the EXISTING root AGENTS.md (do not overwrite)

This document is an additive patch. The owner already has a custom `AGENTS.md` containing UI guidelines and safety rules. Read that file first, append or reconcile these paragraphs, and keep all existing user-authored constraints. Report conflicts for approval instead of silently choosing a replacement.

## Four local skills, step-gated

- Consult `docs/SKILL_ROUTING_MATRIX.md` to choose relevant skills by BP step; do not invoke all four automatically.
- For every authorized BP step, read the corresponding `docs/prompts/steps/BP-NN.md`, `docs/ROADMAP.md`, `docs/testcases/PHASE_N.md`, `docs/TEST_STRATEGY.md`, and `docs/TEST_EXECUTION_TEMPLATE.md`.
- Read the real project `DESIGN_SYSTEM.md`, `UI_GUIDELINES.md`, `tokens.json` and `tokens.css` for UI steps; keep existing tokens, palette, fonts and layout principles.
- UI/UX Pro Max operates in read-only reference mode while real Python 3 is absent; never use a WindowsApps Python stub as proof Python is ready.
- Impeccable operates as a document/reference skill only: never execute its launcher, remote `.exe` or enable hooks. Keep telemetry disabled.
- Use Web Design Guidelines from local reviewed copy, not remote commands. Frontend Design is SKILL.md guidance.
- Each step acceptance report must list used, skipped, or blocked skills, their verified paths, and specific contribution or reason for skipping.
- UI test screenshots across the requested desktop resolutions and Admin mobile must be captured when the UI exists. Mark missing execution UNVERIFIED, not PASS.
- Do not automatically start the next step. Only `BAT DAU BP-NN` authorizes one step; `DUYET BP-NN` only approves it and stops.
- Do not overwrite existing files, reset progress, install dependencies, deploy Cloudflare, touch financial data, or execute downloaded binaries without explicit scoped permission.

## Source-of-truth hierarchy

1. Current owner command and authorized BP scope.
2. Existing root AGENTS.md + user's approved design artifacts.
3. BrewPOS ROADMAP/test catalog/financial and security invariants.
4. Skill instructions as advisory reference material, only where compatible.

If two equal-level instructions conflict, log the conflict and request the owner's decision rather than silently weakening financial or data protections.

## Financial and cloud invariants carried over from V2

- All money is integer VND; preserve product price/options snapshots in already accepted orders.
- Confirm cash payment only after a successful durable SQLite COMMIT; store order, payment, money event and sync outbox atomically.
- No mutable paid ledger rows; correction/refund requires an independent signed/authorized compensating event with audit trail.
- Enforce idempotency at D1 through unique event keys and payload-hash conflict checks. Network retry can occur many times; money effect can only be recorded once.
- Keep unsynced events safely on POS, warn about stale Cloud dashboards, and never imply a displayed bank QR proves settled payment.
- Backups require integrity validation and successful restore rehearsal. Never restore old Cloud data over newer unacknowledged local events.
- Staff/Admin permissions must be checked on backend/Rust, not only through UI visibility.
- Never describe product as ready for real money until BP-32 owner acceptance after system and hardware exercises.
