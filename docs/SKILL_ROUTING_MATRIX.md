# BrewPOS V3 - Skill Selection and Safety Matrix

Source: the owner's reported Windows workspace audit of exactly four local skills. These are **reported installed**, not independently executed or audited by this document. Validate each SKILL.md in the actual workspace.

## Four supported skills

### UI/UX Pro Max

Read its SKILL.md and local data/reference files for design decisions. The Windows Python command currently resolves to a WindowsApps stub; never execute search.py or other Python scripts until a real Python 3 runtime is verified and owner approves execution. No network or shell calls through the skill.

### Frontend Design

Read SKILL.md, apply hierarchy, reusable components and interaction guidance. Its inspected distribution is documentation only. Align every proposal with the approved BrewPOS tokens rather than generating a new palette.

### Impeccable v4.12.0

Read SKILL.md, craft-floor.md and reference/*.md only. Do NOT execute scripts/impeccable.cmd, download impeccable-windows-x64.exe, or enable .agents/hooks.json. Keep telemetry disabled. A checksum check is not authorization to run the binary.

### Web Design Guidelines v1.1.0

Read local SKILL.md and the previously reviewed local command.md snapshot. Apply accessibility, responsive behavior, focus handling and error states. Do not fetch or execute remote guidelines without owner permission.

## Step-specific routing

| Step | Phase | Primary skills | Supporting skills |
|---|---:|---|---|
| BP-00 | 0 | Web Design Guidelines v1.1.0 | UI/UX Pro Max, Frontend Design, Impeccable v4.12.0 |
| BP-01 | 0 | None required (domain/financial tests take priority) | Frontend Design, Web Design Guidelines v1.1.0 |
| BP-02 | 0 | Frontend Design | Web Design Guidelines v1.1.0 |
| BP-03 | 1 | UI/UX Pro Max, Frontend Design, Web Design Guidelines v1.1.0 | Impeccable v4.12.0 |
| BP-04 | 1 | UI/UX Pro Max, Frontend Design, Impeccable v4.12.0, Web Design Guidelines v1.1.0 | None required (domain/financial tests take priority) |
| BP-05 | 1 | UI/UX Pro Max, Frontend Design, Web Design Guidelines v1.1.0 | Impeccable v4.12.0 |
| BP-06 | 1 | Frontend Design, Web Design Guidelines v1.1.0 | UI/UX Pro Max, Impeccable v4.12.0 |
| BP-07 | 1 | Frontend Design, Web Design Guidelines v1.1.0, Impeccable v4.12.0 | UI/UX Pro Max |
| BP-08 | 2 | None required (domain/financial tests take priority) | None required (domain/financial tests take priority) |
| BP-09 | 2 | Frontend Design | Web Design Guidelines v1.1.0 |
| BP-10 | 2 | Frontend Design, Web Design Guidelines v1.1.0 | None required (domain/financial tests take priority) |
| BP-11 | 2 | None required (domain/financial tests take priority) | Web Design Guidelines v1.1.0 |
| BP-12 | 2 | Frontend Design, Web Design Guidelines v1.1.0 | UI/UX Pro Max |
| BP-13 | 2 | Web Design Guidelines v1.1.0 | Frontend Design |
| BP-14 | 2 | Web Design Guidelines v1.1.0 | Impeccable v4.12.0 |
| BP-15 | 2 | None required (domain/financial tests take priority) | None required (domain/financial tests take priority) |
| BP-16 | 3 | None required (domain/financial tests take priority) | None required (domain/financial tests take priority) |
| BP-17 | 3 | None required (domain/financial tests take priority) | None required (domain/financial tests take priority) |
| BP-18 | 3 | None required (domain/financial tests take priority) | None required (domain/financial tests take priority) |
| BP-19 | 3 | Frontend Design | Web Design Guidelines v1.1.0 |
| BP-20 | 3 | Web Design Guidelines v1.1.0 | Frontend Design |
| BP-21 | 4 | UI/UX Pro Max, Frontend Design, Impeccable v4.12.0, Web Design Guidelines v1.1.0 | None required (domain/financial tests take priority) |
| BP-22 | 4 | Frontend Design, Web Design Guidelines v1.1.0, UI/UX Pro Max | Impeccable v4.12.0 |
| BP-23 | 4 | UI/UX Pro Max, Frontend Design, Impeccable v4.12.0, Web Design Guidelines v1.1.0 | None required (domain/financial tests take priority) |
| BP-24 | 4 | Frontend Design, Web Design Guidelines v1.1.0 | UI/UX Pro Max, Impeccable v4.12.0 |
| BP-25 | 4 | Frontend Design, Web Design Guidelines v1.1.0 | Impeccable v4.12.0 |
| BP-26 | 4 | Frontend Design, Web Design Guidelines v1.1.0, Impeccable v4.12.0 | UI/UX Pro Max |
| BP-27 | 5 | None required (domain/financial tests take priority) | None required (domain/financial tests take priority) |
| BP-28 | 5 | Web Design Guidelines v1.1.0 | Frontend Design, Impeccable v4.12.0 |
| BP-29 | 5 | Frontend Design, Web Design Guidelines v1.1.0, UI/UX Pro Max | Impeccable v4.12.0 |
| BP-30 | 6 | Web Design Guidelines v1.1.0, Impeccable v4.12.0 | UI/UX Pro Max, Frontend Design |
| BP-31 | 6 | Web Design Guidelines v1.1.0 | None required (domain/financial tests take priority) |
| BP-32 | 6 | UI/UX Pro Max, Web Design Guidelines v1.1.0, Impeccable v4.12.0 | Frontend Design |

## Skill execution policy

**Non-negotiable skill execution safety**
- User reported four installed skills, but the agent must verify their real paths and SKILL.md in the current workspace before claiming use. Search by metadata or filenames; do not assume folder spelling.
- Read SKILL.md and the relevant local references for the active step only. Skill suggestions never overrule architecture, financial invariants, security requirements, or the owner's explicit scope.
- UI/UX Pro Max: Python 3 is reportedly missing on Windows. Read local CSV/reference content, but do not execute Python scripts unless Python 3 was verified on that machine and execution was approved.
- Impeccable: reference-only mode. Do not run .cmd, do not download/execute .exe, do not enable .agents/hooks.json, and do not turn telemetry on.
- Web Design Guidelines: use the reviewed local snapshot; do not silently refetch remote material or run remote commands.
- Frontend Design: SKILL.md is reference guidance; no external installer should run.
- Do not install additional skills, packages, hooks, CLIs or scripts solely to satisfy a checklist without owner approval.
- When a skill is missing, blocked or irrelevant, mark it SKIPPED or UNVERIFIED with a reason. Do not claim tool use without evidence.

## Skill evidence required per step

For each skill invoked, report skill name, verified file path, which local references were read, specific design/code decisions affected, and manual/automated test evidence. Report which skills were deliberately skipped. When no relevant skill exists for D1/SQLite/Rust/security, use native engineering practices and project tests rather than pretending a UI skill covers them.

## Owner-reported installation audit baseline (verification required on target Windows system)

| Skill | Reported version/license | What the owner inspected | Safe execution mode |
|---|---|---|---|
| UI/UX Pro Max | MIT | core.py, design_system.py, preview.py, reasoning_contract.py, search.py, validate_data.py; local CSV data | SKILL.md/data reference only until real Python 3 is installed and execution is approved |
| Frontend Design | Apache-2.0 | SKILL.md only, no executable script | SKILL.md guidance |
| Impeccable | v4.12.0 / Apache-2.0 | `scripts/impeccable.cmd`, engine checksum manifest, `config.json` telemetry=false; hooks deliberately not enabled | SKILL.md, `reference/*.md`, `craft-floor.md` only, no launcher/exe/hooks |
| Web Design Guidelines | v1.1.0, license per repo | Local SKILL.md and reviewed `command.md` snapshot, checksum below | Static local reference only |

Owner-reported SHA-256 for local command.md snapshot (not independently rehashed here):
`d246b026f4f29b5823a9cc857f9edf3d2507002e055e32040cadeaf3b38e0234`.

The reported Windows workspace had a WindowsApps `python` stub, not real Python 3. An agent must verify this against current executable paths and command output instead of inferring executable availability from PATH. The owner already built a design system; do not substitute the UI/UX Pro Max design-system generator for the owner's approved tokens.
