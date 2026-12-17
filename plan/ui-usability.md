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
- [x] Findings list written here, each with a proposal
- [x] Each finding marked picked or rejected by the user
Depends on: S-41
Kind: research
Status: done

Findings (the user added none of their own):
1. Picked, S-44. Host edit: Accept and Cancel both keep the edits, and undo does not cover them (`DecodeSessionBar.svelte`). Make Cancel revert the session's edits.
2. Rejected. Host-symbol edit opens only with Alt+click, which KDE and Xfce take for moving windows; proposal was a visible "Symbols" mode button.
3. Picked, S-45. Build firmware is disabled while edits are unsaved (`LocalFirmwareBuild.svelte`). Merge into one "Write & build".
4. Picked, S-46. ZMK lane order (`App.svelte`). Order it Source · Draft · Undo · Redo · Discard · Write files · Build firmware.
5. Rejected. Add layer and conditional-layer rules show only on hover over the legend; proposal was a "Layers" button.
6. Rejected. A single click on a layer name renames it; proposal was double-click.
7. Picked, S-47. The eye on layer row 0 switches glyphs and ZMK codes, on other rows it shows or hides the layer (`HostLegendLayerRow.svelte`). Give row 0 a labelled "Glyphs / Codes" toggle.
8. Rejected. Combos, an edit mode, sits among the view toggles; proposal was to move it into the ZMK lane.
9. Picked, S-48. Combo panel labels (`ComboPanel.svelte`, `ComboTimeoutControls.svelte`): "Slow" is both a checkbox and a preset, "Norm" and "Def" are cryptic, "Id · {id}" repeats the input.
10. Rejected. Remember chips next to host profiles; proposal was to remove them.
11. Picked, S-49. "Export xkb" in the profile menu repeats the Linux install dialog (`HostProfileMenu.svelte`). Remove it.
12. Picked, S-50. Stack stays disabled below 3 host languages (`HostLegendView.svelte`). Hide it instead.
Not picked, side notes: `KeyboardPicker.svelte` has a "Local" label branch that never shows; Write files has no tooltip.

### S-43 Changes view
A separate view, opened from the Draft label, that shows the board with only the changed keys marked; each marked key shows its old and new binding (`&kp A` → `&kp B`), every other key is dimmed, and each layer row in the legend shows how many keys changed on it (the UI has no layer tabs). Changes not tied to one key (layer rename, add or remove, combos, hold-tap timing, knob bindings) are listed below the board. `diffKeymaps` in `keymap-core` already returns layer and key index for each binding change.
- [x] After changing one key on layer 2, layer 2's row in the legend shows 1 and that key shows its old and new binding
- [x] A renamed layer and a changed combo appear in the list below the board
- [x] Decided in this step: whether Write files opens this view first or the view is reachable only from the Draft label
Depends on: S-42
Decision: the view opens only from the "Changed" chip; Write files writes at once. A view before each save would cost a click every time and clash with S-45.
Note: the view draws only the layers with key changes, in their layer colours, and ignores the eye toggles and Stack; the legend is read-only while it is open; `keymapChangesView` and `formatKeymapChange` in `keymap-core` build its data and lines.
Open: `diffKeymaps` compares layers by position, so deleting a middle layer shows as a rename plus a removal with every later key rebound. The e2e suite was not run.
Status: done

### S-44 Cancel reverts a host edit session
Accept and Cancel in `DecodeSessionBar.svelte` both keep the glyph picks, because each pick is saved at once and undo does not cover host edits. Cancel (and Escape) restores the host layout as it was when the session started; Accept keeps the edits.
- [x] After picking a glyph, Cancel shows the old glyph again and a reload still shows the old one
- [x] After picking a glyph, Accept keeps it across a reload
- [x] Cancel's tooltip says it reverts
- [x] Opening the Changes view during a host edit session ends the session the way Cancel does
Depends on: S-42
Decision: Cancel, Escape, a click outside the card and opening the Changes view revert; Accept and Enter keep; a keyboard switch and logout keep. A copy forked from a system layout during the session is deleted on Cancel.
Note: the undo record is kept per layout id (created by the session, or the table it held before) plus each language's layout at session start; Cancel restores the tables, deletes only the copies the session made, and reselects the starting layouts. A keyboard switch by mouse never keeps edits in practice, because the click on the source menu reverts the session first. A reload or closed tab keeps the edits.
Open: renaming, deleting, importing or copying a profile while a session is open is not undone (disabling the profile menu during a session is the simpler fix). After a keyboard switch during a cancel, the old keyboard's saved legend still names the deleted copy, so it shows the unknown-layout note on its next load. The "Created copy" note can stay after Cancel. Enter on a focused control outside the card still accepts. The e2e suite was not run; `e2e/demo.spec.ts` now accepts its pick before switching demo.
Status: done

### S-45 Write & build in one click
Build firmware in `LocalFirmwareBuild.svelte` is disabled while edits are unsaved. With unsaved edits the button reads "Write & build", writes the files, then starts the build; the "Write files first" hint goes.
- [x] With unsaved edits, one click writes the files and starts the build
- [x] A failed write does not start the build and shows the write error
Depends on: S-42
Decision: the build starts only when the write and the reload after it succeed; a write error shows in the existing save notice.
Status: done

### S-46 Reorder the ZMK lane
Order the ZMK lane in `App.svelte` as Source · Draft · Undo · Redo · Discard · Write files · Build firmware, and update the lane description in `docs/TARGET_SYSTEM.md`.
- [x] The lane shows the controls in that order
- [x] `README.md` and `docs/TARGET_SYSTEM.md` say the "Changed" chip opens the Changes view
Depends on: S-42
Decision: Discard sits in its own group after Undo and Redo, shown under the same condition as before; the ZMK status chip now comes after Source, so it no longer lines up with the Host chip. ADR 0004's lane sentence is updated too.
Status: done

### S-47 Glyphs / Codes toggle on layer row 0
The eye on layer row 0 in `HostLegendLayerRow.svelte` switches host glyphs and raw ZMK codes, while on other rows it shows or hides the layer. Row 0 gets a labelled "Glyphs / Codes" toggle instead.
- [x] Row 0 shows the labelled toggle and no eye; other rows keep the eye
- [x] The toggle is hidden or inert while the Changes view is open, like the other legend controls
Depends on: S-42
Decision: a segmented Glyphs / Codes button pair with `aria-pressed`; the coach tour's eye step now points at row 1.
Status: done

### S-48 Clear combo panel labels
In `ComboPanel.svelte` and `ComboTimeoutControls.svelte`: the slow-release checkbox reads "Hold until all keys released", the timeout presets read Fast / Normal / Slow / Default, and "Id · {id}" reads "Id".
- [x] The panel shows the new labels and no "Norm" or "Def"
Depends on: S-42
Decision: the "def" tag after the timeout value reads "default" too; the props row wraps to fit the longer labels.
Status: done

### S-49 Remove Export xkb from the profile menu
The per-profile "Export xkb" in `HostProfileMenu.svelte` repeats the Linux install dialog in the Host lane. Remove the button and its docs mentions; the install dialog stays.
- [x] The profile menu has no Export xkb; the Linux install dialog still exports
Depends on: S-42
Decision: `AGENTS.md` and ADR 0004 no longer name Export xkb; `exportUserHostLayoutXkb` stays, since the install dialog uses it.
Status: done

### S-50 Hide Stack below 3 host languages
Stack in `HostLegendView.svelte` stays disabled until 3 host languages exist. Hide it below 3 and update the "Stack stays pale" line in `docs/TARGET_SYSTEM.md`.
- [x] With 2 languages Stack is not shown; with 3 it shows and works
Depends on: S-42

### S-51 Show whether the firmware build matches the saved files
The build server (`docker/zmk-build.py`) keeps only the last build's state and files, in memory. At build start it hashes the files the build reads (`config/`, `build.yaml`, `boards/` in the zmk-config) and saves the hash with the result in the output folder, so a restart keeps it. `GET /status` hashes again and reports whether the files on disk still match the last successful build; `LocalFirmwareBuild.svelte` shows "Up to date with saved files" or "Saved files changed since this build" next to the built files.
- [ ] After a successful build and no file change, the UI says up to date
- [ ] After Write files changes a keymap, the UI says the saved files changed
- [ ] After restarting the build server, the last build and its match state are still shown
Depends on: S-43

### S-52 Match layers by name in the keymap diff
`diffKeymaps` in `keymap-core` compares layers by position, so deleting a middle layer shows in the Changes view as a rename plus a removal, with every key of the later layers rebound. Match layers by name first, then pair the unmatched ones by position, so a renamed layer still counts as a rename. Binding changes and the per-layer counts use the draft's layer index.
- [x] Deleting Nav from Base / Nav / Sym lists only "Layer 1 removed: Nav" and marks no key as changed
- [x] Adding a layer in the middle lists only the added layer
- [x] Renaming a layer still lists one rename
Depends on: S-43
Open: `diffKeymaps` also decides equality (`keymapsAreEqual`, `isDirty`, `sameBaseline`, `applyPublished`, the stale-draft check), so two keymaps with the same layers in another order now compare as equal: a reorder in the draft leaves Write files disabled, and a reorder in the repo keeps the old draft, whose next commit undoes it.
