# UI usability

Make the editor easier to use: remove the Scheme view, review the screens, and show what changed before Write files.

### S-41 Remove Scheme
Scheme shows every matrix position with row and column rails and turns an empty position into a key; it only helps while writing an `info.json`, which is easier to edit directly. Delete the Scheme toggle, `MatrixSchemeOverlay.svelte`, `matrix-scheme.ts`, `schemeMode` and the promote-absent-key logic in the editor state, their tests, and the Scheme lines in `AGENTS.md` and `docs/TARGET_SYSTEM.md`. `baselineLayout` and core `promoteAbsentLayoutKey` and `cloneLayout` exist only for promotion and go too; no path writes the layout back to `info.json`. The README Scheme section with `docs/screenshots/scheme-lily58.png`, and the Scheme lines in ADR 0004 and `running-locally.md`, go as well.
- [x] Positions without a key in `info.json` stay hidden on the board
- [x] `grep -ri scheme` finds no Scheme view in `apps/web/src`, `AGENTS.md` or `docs/` (the colour scheme of the theme excepted)
- [x] Lint and tests pass
Depends on: none
Note: the Colors toggle now spans the full width; `cloneLayout` left keymap-core with its last caller; the "Show empty row" rule in `AGENTS.md` and ADR 0004 stays without its Scheme clause.
Open: `apps/web/public/og.jpg` still shows Scheme and its alt text in `apps/web/index.html` names it; replace both together. The e2e suite was not run.
Status: done

### S-42 Review the usability of the editor
Go through the main screen, the header lanes, the key dialog, Combos and the Host lane in the code and docs, and collect the user's own list of what bothers them. Write each finding with a proposal (remove, merge, rename or move) into this step; the user marks each one picked or rejected, and each pick becomes its own step from S-44 on.
- [ ] Findings list written here, each with a proposal
- [ ] Each finding marked picked or rejected by the user
Depends on: S-41
Kind: research

### S-43 Changes view
A separate view, opened from the Draft label, that shows the board with only the changed keys marked; each marked key shows its old and new binding (`&kp A` → `&kp B`), every other key is dimmed, and each layer tab shows how many keys changed on it. Changes not tied to one key (layer rename, add or remove, combos, hold-tap timing, knob bindings) are listed below the board. `diffKeymaps` in `keymap-core` already returns layer and key index for each binding change.
- [ ] After changing one key on layer 2, layer 2's tab shows 1 and that key shows its old and new binding
- [ ] A renamed layer and a changed combo appear in the list below the board
- [ ] Decided in this step: whether Write files opens this view first or the view is reachable only from the Draft label
Depends on: S-42
