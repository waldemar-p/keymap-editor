# Key capture

A **Capture** toggle in the editor: while it is on, each key press on the connected keyboard highlights the key on the board, the layer it belongs to and the function it sends.

Deferred: set aside for now; `AGENTS.md` lists this plan under `skip:` until it is picked up again.

## Phase 0: open questions

### S-37 Decide how key presses reach the editor
The browser sees only what the keyboard sends to the host: keycodes and modifiers, the same over USB and Bluetooth. It never learns the active layer, and layer keys (`&mo`, the hold of a hold-tap), Bluetooth and output keys and macros send nothing it can see.
- Option A, browser only: map each `keydown` back to the keys whose binding sends that keycode and highlight every match. No firmware change; ambiguous when one keycode sits on several keys or layers; keys the OS swallows (e.g. Super) never arrive.
- Option B, firmware module: a ZMK module reports active layers and pressed key positions over raw HID, and the editor reads them with WebHID (Chromium-based browsers only). Exact, including layer keys; needs S-38 first. A raw HID module for ZMK exists (`zzeneg/zmk-raw-hid`, USB and Bluetooth), but its README covers only host-to-keyboard data.
- Also decide: while capture is on, does the page swallow key presses so typing cannot edit anything?
- [x] Decision recorded: A, B, or A first and B later
- [x] Decision recorded: swallow key presses during capture or not
Depends on: none
Kind: decision
Decided: option A, browser only. While capture is on, the page swallows key presses; a click on the toggle turns capture off, since Escape may be a key to capture.

### S-38 Check whether a ZMK module can report layers and key positions
Find out whether a module can send layer-state and position events to the host over raw HID on the ZMK version this keyboard builds (`v0.3` in `config/west.yml`), over USB and Bluetooth, and what it costs in flash, RAM and battery.
- [ ] Findings recorded: sending path, ZMK version support, report format, cost
Depends on: S-37 (only if B is picked)
Kind: research

## Phase 1: build

### S-39 Capture mode in the browser (option A)
A toggle in the editor; while on, a `keydown` highlights each key whose binding on any layer sends that keycode, names the layer, and shows the modifiers.
- [ ] Pressing `Q` highlights the `Q` key on layer 0
- [ ] Pressing `!` highlights its key on the layer that holds it
- [ ] A keycode on several keys highlights all of them
Depends on: S-37

### S-40 Capture from the firmware module (option B)
The module from S-38 in the zmk-config, and a WebHID reader in the editor that highlights the reported key position and active layers.
Depends on: S-37, S-38
