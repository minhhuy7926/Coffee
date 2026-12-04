# BrewPOS V3 - First launch with 4 installed design skills

# BrewPOS - Phase 0: Preparation and environment

## Owner authorization in this prompt

`BAT DAU BP-00`

**IMPORTANT:** This phase kickoff authorizes **only BP-00**. It does NOT grant permission for every step in this phase. No predecessor. If BP-00 was already audited, do not overwrite it; request acceptance instead.

## Stage objective and step order

- `BP-00` - Workspace and skill audit: Inventory repo, git status, Windows toolchain, Node, Rust, Tauri prerequisites, installed .agents/skills and each SKILL.md. Create docs/ENVIRONMENT_AUDIT.md.
- `BP-01` - MVP scope and acceptance contract: Create docs/REQUIREMENTS.md, docs/DOMAIN_RULES.md, docs/DECISIONS.md. Lock single-store scope, Staff/Admin roles, order states, VND integer rules and offline constraints.
- `BP-02` - Initialize Windows desktop repository: Initialize Tauri 2 + React + TS + Vite and monorepo folders; add scripts, lint and starter tests.

## Skills during this phase

- Potential primary skills across the stage: Web Design Guidelines v1.1.0, Frontend Design.
- Potential supporting skills across the stage: UI/UX Pro Max, Frontend Design, Impeccable v4.12.0, Web Design Guidelines v1.1.0.
- Step-level applicability overrides phase-wide suggestions. Consult `docs/SKILL_ROUTING_MATRIX.md`; do NOT run all four for every step.

**Non-negotiable skill execution safety**
- User reported four installed skills, but the agent must verify their real paths and SKILL.md in the current workspace before claiming use. Search by metadata or filenames; do not assume folder spelling.
- Read SKILL.md and the relevant local references for the active step only. Skill suggestions never overrule architecture, financial invariants, security requirements, or the owner's explicit scope.
- UI/UX Pro Max: Python 3 is reportedly missing on Windows. Read local CSV/reference content, but do not execute Python scripts unless Python 3 was verified on that machine and execution was approved.
- Impeccable: reference-only mode. Do not run .cmd, do not download/execute .exe, do not enable .agents/hooks.json, and do not turn telemetry on.
- Web Design Guidelines: use the reviewed local snapshot; do not silently refetch remote material or run remote commands.
- Frontend Design: SKILL.md is reference guidance; no external installer should run.
- Do not install additional skills, packages, hooks, CLIs or scripts solely to satisfy a checklist without owner approval.
- When a skill is missing, blocked or irrelevant, mark it SKIPPED or UNVERIFIED with a reason. Do not claim tool use without evidence.


## Mandatory UI baseline (whenever UI is touched)

Use the user's existing approved UI baseline (do not replace it): Square POS x Linear x Stripe Dashboard in Operate mode; neutrals #F6F7F9/#FFFFFF/#EEF1F5, text #111827, primary #1D4ED8; Be Vietnam Pro offline self-hosted with Segoe UI fallback; JetBrains Mono only for identifiers; Vietnamese IME-safe inputs; 4px spacing grid; 44x44px minimum touch targets; :focus-visible; tabular numerals for integer VND formatted via vi-VN; Lucide SVG (not emoji as controls); no gradients, glassmorphism or oversized corners. Screenshot matrix for UI-relevant work: 1280x720, 1366x768, 1920x1080, 2560x1440; Admin mobile too. Check overflow, contrast, keyboard, states and text clipping. These are user-provided baselines, not proof of tests in this environment.

## Required testing and acceptance

- Read `docs/testcases/PHASE_0.md` and `docs/TEST_MATRIX.md`. The existing total of 100 TCs across seven phases is retained unchanged.
- Execute and report only the TC IDs for the *authorized* step. Do not claim tests for later steps.
- Use `docs/TEST_EXECUTION_TEMPLATE.md` and `docs/ACCEPTANCE_TEMPLATE.md`.
- Never claim installed skills passed UI, finance, restore, or security tests merely by reading documentation.
- Use exact screen sizes only when a UI is executable; a non-running UI is UNVERIFIED.

## Execute ONLY the first authorized step

Read `docs/prompts/steps/BP-00.md` now and implement ONLY that step. The per-step prompt gives its exact TC IDs, deliverable and acceptance gate. After reporting, STOP for owner acceptance; never move on without another `BAT DAU BP-NN`.


## Critical existing-work check

The owner reports that the four skill audits, DESIGN_SYSTEM.md, UI_GUIDELINES.md, tokens.json and tokens.css may already exist in E:\quanLyCofffee. Treat those files as user work: read and inventory, never overwrite or regenerate. If BP-00 is already submitted for acceptance, do not run the same audit again; explain how to review it. Otherwise audit BP-00 only.
