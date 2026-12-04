# BrewPOS V3 - Existing UI Baseline Integration (No Overwrite)

The owner reports these files already exist in the real Windows workspace and must be treated as the local sources of truth:

- `DESIGN_SYSTEM.md`
- `UI_GUIDELINES.md`
- `tokens.json`
- `tokens.css`
- `AGENTS.md` (the owner's ~6 KB original UI policy; NOT replaced by this pack)

The user has described the content, but the exact existing files have not been supplied here. The agent MUST read their actual contents before UI work; do not fabricate sections, paths or token values not found in the workspace. If files are missing or appear in a different path, report it and request a scoped fix; never reconstruct them silently. Prefer to import and reuse the existing tokens rather than create a second styling system.

## User-provided constraints

Use the user's existing approved UI baseline (do not replace it): Square POS x Linear x Stripe Dashboard in Operate mode; neutrals #F6F7F9/#FFFFFF/#EEF1F5, text #111827, primary #1D4ED8; Be Vietnam Pro offline self-hosted with Segoe UI fallback; JetBrains Mono only for identifiers; Vietnamese IME-safe inputs; 4px spacing grid; 44x44px minimum touch targets; :focus-visible; tabular numerals for integer VND formatted via vi-VN; Lucide SVG (not emoji as controls); no gradients, glassmorphism or oversized corners. Screenshot matrix for UI-relevant work: 1280x720, 1366x768, 1920x1080, 2560x1440; Admin mobile too. Check overflow, contrast, keyboard, states and text clipping. These are user-provided baselines, not proof of tests in this environment.

## UI acceptance addendum (not extra numbered TC)

- For steps with UI: run the existing TC-BP... tests AND check visual states: default, hover, focus-visible, active, disabled, loading, empty, error, selected where relevant.
- Validate keyboard-only flows, Vietnamese IME composition, touch area, clipping, zoom/DPI, pricing legibility and accessible colors.
- Use the screenshot matrix above only where an executable UI exists; mark non-executable screens UNVERIFIED (never PASS).
- Screenshots and measurements are evidence; merely reading a SKILL.md is NOT a passed UI test.
- If a proposed design conflicts with the owner's tokens, the approved tokens win. Record suggested changes as proposals for the owner.

## Non-UI safeguards

Financial/SQLite/Cloudflare/Rust test cases retain their full P0 importance; no design skill can waive them or certify financial safety. Cloudflare deployment is not permitted without explicit owner authorization.

## Owner-provided additional verification targets

- Body label line-height must be at least 1.4 where needed to display Vietnamese diacritics safely.
- The supplied contrast-ratio claims are an input baseline, not a substitute for checking actual rendered combinations after implementation.
- Component variants should cover the applicable states: default, hover, focus-visible, active, disabled, loading, empty, error, and selected.
- The reported token.css has 148 variables and 66 `var()` references; count this as an audit hint, not a reason to overwrite a subsequently approved token update.
- If the work step contains no UI, mark screenshot and aesthetic skill checks NOT_APPLICABLE; still run its financial/security/database test cases.
