# BrewPOS V3 - Which prompt to send

1. Merge `docs/antigravity/AGENTS_MERGE_ADDENDUM.md` into the existing `AGENTS.md` after reviewing the diff. Never overwrite it blindly.
2. Preserve existing `DESIGN_SYSTEM.md`, `UI_GUIDELINES.md`, `tokens.json`, `tokens.css`, and `docs/PROGRESS.md`.
3. If existing BP-00 status is unknown, paste `PROMPT_CONTINUE.md` for a read-only audit. If BP-00 was never started, paste `PROMPT_START.md` or `docs/prompts/steps/BP-00.md`.
4. For each subsequent BP, the owner pastes `docs/prompts/steps/BP-NN.md` (or issues `BAT DAU BP-NN` with an explicit reference to that file).
5. Phase kickoff prompts in `docs/prompts/PHASE_N.md` are only a roadmap and first-step authorization; they NEVER approve automatic work on the full phase.
6. At end of each step inspect `docs/test-results/BP-NN.md` and `docs/acceptance/BP-NN.md`; request changes with `SUA BP-NN: ...` or approve with `DUYET BP-NN`.
7. `DUYET` only changes status; it does not begin the next step. Start the next one with a separate `BAT DAU`.

Suggested review summary: actual skill path and material, changed files, manual checks, screenshot matrix, actual TC results, logs, lingering blockers, source diff, owner signoff status.
