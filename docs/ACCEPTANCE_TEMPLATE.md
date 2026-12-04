# BrewPOS - Acceptance Report Template

# Acceptance report: BP-NN - [title]

## 1. Scope completed
- [Actual work delivered; no aspirational claims]

## 2. Changed files
| Path | Purpose |
|---|---|
| ... | ... |

## 3. Test cases required by this step (mandatory)
- Read `docs/TEST_STRATEGY.md`, `docs/TEST_MATRIX.md`, and the active Phase case file.
- Copy `docs/TEST_EXECUTION_TEMPLATE.md` to `docs/test-results/BP-NN.md` and fill with ACTUAL observations.

| TC ID | Priority | Preconditions verified | Actual command / manual actions | Expected vs actual | Result | Evidence path |
|---|---|---|---|---|---|---|
| TC-BPNN-01 | P0/P1 | ... | ... | ... | PASS / FAIL / BLOCKED / UNVERIFIED / NOT_RUN | ... |

**Execution summary:** P0 PASS ... / FAIL ... / BLOCKED ... / UNVERIFIED ...; P1 PASS ... / FAIL ...

### Commands actually executed
| Command / action | Environment | Exit code | Result | Evidence path |
|---|---|---|---|---|
| ... | Windows/CI/etc. | ... | PASS / FAIL / UNVERIFIED | ... |

## 4. Owner acceptance on Windows
1. [Exact command to run]
2. [Exact clicks/actions]
3. [Expected result]
4. [One failure / edge case to try]

## 5. Risks, unresolved items and test gaps
- [Explicitly list, even if none found.]

## 6. Evidence and revision
- Screenshots:
- Logs:
- Git commit / diff:

## 7. Owner decision & test gate
- Test execution log: `docs/test-results/BP-NN.md`
- Any P0 failure? YES/NO
- Any unverified hardware/Cloud prerequisites? YES/NO (list)
- Known limitations accepted? PENDING OWNER REVIEW

## 8. Gate
- Current step: BP-NN
- Status: AWAITING_OWNER_ACCEPTANCE
- Next step: NOT STARTED

**Owner controls**
- `DUYET BP-NN`: accept, update progress, stop.
- `SUA BP-NN: ...`: revise current work, retest, resubmit.
- `BAT DAU BP-NEXT`: begin the next step after previous approval.
- *(Nếu `BP-NN` thuộc `AUTO_ACCEPTANCE_ALLOWED` trong `docs/AUTO_ACCEPTANCE_POLICY.md` và thỏa 100% điều kiện tự nghiệm thu, ghi nhận thêm `approval_mode: AUTO`, `approval_authority: OWNER_DELEGATED_POLICY`, `policy_version`, `source_revision`, `approved_at`, `remaining_limitations`.)*


## V3 supplement: skill usage and design source verification

| Skill | Actual SKILL.md path | Status USED / REFERENCED / SKIPPED / BLOCKED | Decision affected / reason | Evidence |
|---|---|---|---|---|
| UI/UX Pro Max | | | | |
| Frontend Design | | | | |
| Impeccable | | | | |
| Web Design Guidelines | | | | |

- Existing UI assets located/read (`DESIGN_SYSTEM.md`, `UI_GUIDELINES.md`, `tokens.json`, `tokens.css`):
- Any contradictions with previously approved tokens/UI rule? Owner-approved change required if yes.
- UI screenshot / keyboard / touch / IME evidence where applicable; or `NOT_APPLICABLE` with reason.
- No Impeccable binary or hooks run, no unverified Python script run, no remote command executed without permission.
- Do NOT mark a BP step APPROVED without the owner's command.
