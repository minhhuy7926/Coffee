# BrewPOS V1 - Progress

These statuses are initial placeholders, not claims of completion. Test cases are planned only; all statuses initially NOT_RUN.

Current authorized step: NONE
Current active status: NOT_STARTED
Latest owner-approved step: NONE

| Step | Status | Date | Evidence / Notes |
|---|---|---|---|
| BP-00 | NOT_STARTED | - | - |
| BP-01 | NOT_STARTED | - | - |
| BP-02 | NOT_STARTED | - | - |
| BP-03 | NOT_STARTED | - | - |
| BP-04 | NOT_STARTED | - | - |
| BP-05 | NOT_STARTED | - | - |
| BP-06 | NOT_STARTED | - | - |
| BP-07 | NOT_STARTED | - | - |
| BP-08 | NOT_STARTED | - | - |
| BP-09 | NOT_STARTED | - | - |
| BP-10 | NOT_STARTED | - | - |
| BP-11 | NOT_STARTED | - | - |
| BP-12 | NOT_STARTED | - | - |
| BP-13 | NOT_STARTED | - | - |
| BP-14 | NOT_STARTED | - | - |
| BP-15 | NOT_STARTED | - | - |
| BP-16 | NOT_STARTED | - | - |
| BP-17 | NOT_STARTED | - | - |
| BP-18 | NOT_STARTED | - | - |
| BP-19 | NOT_STARTED | - | - |
| BP-20 | NOT_STARTED | - | - |
| BP-21 | NOT_STARTED | - | - |
| BP-22 | NOT_STARTED | - | - |
| BP-23 | NOT_STARTED | - | - |
| BP-24 | NOT_STARTED | - | - |
| BP-25 | NOT_STARTED | - | - |
| BP-26 | NOT_STARTED | - | - |
| BP-27 | NOT_STARTED | - | - |
| BP-28 | NOT_STARTED | - | - |
| BP-29 | NOT_STARTED | - | - |
| BP-30 | NOT_STARTED | - | - |
| BP-31 | NOT_STARTED | - | - |
| BP-32 | NOT_STARTED | - | - |

## State meanings
- NOT_STARTED: Not authorized / not implemented.
- IN_PROGRESS: Owner authorized this specific step.
- AWAITING_OWNER_ACCEPTANCE: Work delivered; waiting for owner's manual review.
- AWAITING_FIX: Feedback to address before approval.
- BLOCKED: Environment/permission blocker, with evidence.
- APPROVED: Explicitly approved by owner.

Never mark a step APPROVED on the agent's own judgment.

## Test evidence tracking (V2)

- Test catalog: `docs/TEST_MATRIX.md`; procedures: `docs/testcases/PHASE_0.md` ... `PHASE_6.md`.
- For each authorized step, save actual execution output as `docs/test-results/BP-NN.md` using the template.
- **Initial results: no test case executed; no step approved.**
- A result `UNVERIFIED` is not equivalent to PASS.
