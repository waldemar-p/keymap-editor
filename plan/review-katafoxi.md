# Review findings for the katafoxi rewrite

Fix the confirmed findings of the review of the katafoxi rewrite (`e794679..8088899`): data loss and file corruption first, then security and deploy hardening, licences, docs and code quality. Refuted findings are left out.

## Phase 0: open questions

### S-1 Check the committed web dev env file for secrets
`apps/web/.env.development` was added in history and is git-ignored now; the Bash guard keeps agents from reading it.
- [x] The user ran `git log --all -p -- apps/web/.env.development` and confirmed it holds no secret, or rotated what it held
Depends on: none
Kind: human
Outcome: the command prints nothing, so no commit on any local branch ever touched that path; there is nothing to rotate.
Status: done

### S-2 Decide whether this fork is deployed and under which name
The deploy config, `apps/web/index.html` (canonical, og), `robots.txt`, `sitemap.xml`, `GitHubLink.svelte`, the GitHub App slug default `keymap-editor-extended` and `docs/deploy-vps.md` point at katafoxi's domain and repo. The answer decides whether the deploy steps (S-15, S-16) and the rebranding are worth doing, and whether commits by the GitHub App instead of the user (installation token, 5-minute access cache) are acceptable.
- [x] Decision recorded: deploy or not, domain, App name, repo link
- [x] Decision recorded: keep App-attributed commits or commit with the user token
Depends on: none
Kind: decision
Decision: no deploy. The fork runs locally through `compose.local.yml` with the Local and Clipboard sources and GitHub off, so domain, App name, rebranding and the App-commit question do not apply. S-12, S-13, S-15, S-16 and the GitHub part of S-14 wait until a deploy is planned.
Status: done

## Phase 1: data loss and file corruption

### S-3 Keep hold-tap nodes the model does not list
`spliceHoldTapsIntoDts` (`packages/keymap-core/src/dts-behaviors.ts:787`) deletes every hold-tap node and override whose code is missing from `keymap.holdTaps`. Reached when the parse drops `holdTaps` (macro timing such as `tapping-term-ms = <TAPPING_TERM>`, or `#ifdef` around hold-taps) and the user then picks a preset: `ensureHoldTapPreset` returns `[preset]` and the save wipes the file's own hold-taps. A named node `&hm` plus an `&hm {…}` override also loses the override block, including non-timing props.
- [x] Test: a file with a macro-timed hold-tap plus an added preset keeps the original node byte-identical
- [x] Test: a named node with an override keeps `hold-trigger-key-positions` after a timing change
- [x] Unknown nodes are left in place; only nodes the model lists are rewritten or inserted
Depends on: none
Status: done

### S-4 Splice comma-grouped `sensor-bindings` without corrupting the file
`findAnglePropStatement` (`dts-scan.ts:290`) ends the statement at the first `>`, so `sensor-bindings = <…>, <…>;` is written back as `<…>;, <…>;` on every save (`applySensorBindings`, `keymap.ts:593`, has no unchanged check). The parse also keeps only the first group.
- [x] Test: parse reads all groups of `sensor-bindings = <&inc_dec_kp A B>, <&inc_dec_kp C D>;`
- [x] Test: a no-op save of that file is byte-identical
- [x] Test: an edited save produces one valid statement
Depends on: none
Status: done

### S-5 Stop macro expansion from re-expanding itself
`expandMacros` (`dts-keymap.ts:158`) re-expands up to 32 passes with no self-reference guard or size cap: `#define X X X` doubles each pass. It runs synchronously in the API on GitHub and Local loads, so one crafted repo blocks the shared server.
- [x] Test: `#define X X X` with `&kp X` expands once, as cpp does, and returns fast
- [x] Test: `#define A &kp A` does not nest
- [x] An output size cap returns a parse warning instead of allocating
- [x] Test: indirect cycle `#define A B` / `#define B A C` stops at the painted name (`&kp A C`)
- [x] `macrosAppearInText` scans the text once instead of running a regex per `#define`
- [x] `tokenizeBindingsDetailed` (`dts-scan.ts`) is linear on long tokens
- [x] Only bindings that use a macro are expanded and charged to the budget
- [x] English UI message for `macros_expansion_limit` (`keymap-save-warnings.ts`)
Approach: recursive per-word expansion with an active-name set (cpp painted-blue rule), a per-parse budget shared by layers, sensor-bindings and combos (output characters plus each expanded macro name), and a nesting cap of 32, both reported as `macros_expansion_limit`.
Open: `compileMacros` tokenizes every `#define` value to set `multiBinding`, also for unused ones, and Save compiles twice; linear, about 1 s for a 2 MB file of 128k defines.
Depends on: none
Status: done

### S-6 Bind stored drafts to the GitHub commit they started from
`StoredDraft` (`apps/web/src/lib/draft-storage.ts:24`) has no base sha. After a 409 Reload, Restore puts the whole old keymap over the new head and the next commit undoes the other person's changes (`persist-draft.ts:174`); when the draft was already handled, Reload drops live edits without asking (`select-keyboard.ts:94`, `:127`). Since S-7 a keyboard switch writes the pending edit first, so a 409 Reload of an unhandled draft always reaches the Restore prompt; the App test "retries Commit with the reloaded GitHub head sha" expects that prompt and changes with this step.
- [ ] The stored draft carries the head sha (and baseline) it was based on
- [ ] Restore on a changed head warns that the branch moved on and does not silently overwrite
- [ ] Reload with a changed head never drops unsaved edits without a prompt
- [ ] e2e: 409 → Reload → prompt covers both paths
Depends on: none
Deferred: GitHub off (S-2).

### S-7 Flush the pending draft write before switching or logging out
`selectKeyboard` (`select-keyboard.ts:27`) and `reset()` (`state.svelte.ts:249`) cancel the 400 ms persist timer without writing. Also fix the flaky `e2e/github.spec.ts:98`, which races the same timer.
- [x] Test: edit, then switch keyboard within 400 ms; the draft is in IndexedDB
- [x] Same for logout
- [x] `resetForTests` still drops a pending draft without writing
- [ ] `github.spec.ts:98` waits deterministically instead of racing the debounce
Depends on: none
Note: logout is GitHub-only (off per S-2), but `clearLoadedKeymap` is source-agnostic, so its unit test stays. The e2e cannot run in the `dev` container (no Playwright browsers); verify it on a host with Chromium.
Open: the e2e box needs a host with Playwright Chromium. Tests: the null-keymap case asserts only the save count, the migration case neither order nor identity, and T1 deletes `other` only after its asserts pass.
Status: done (e2e box deferred)

### S-8 Write layer bindings in key order
`layerBindingGrid` (`layout.ts:22`) and `renderTable` order cells by `(row, col)`; an `info.json` whose row/col order differs from key order permutes the bindings of every edited layer, while parsing reads them back by index. Logic dates from upstream.
- [x] Test: layout `[{row:1,col:0},{row:0,col:0}]` with `&kp A`, `&kp B` saves as `&kp A &kp B`
- [x] Row/col only decides line breaks and padding, never order
Depends on: none
Status: done

### S-9 Keep per-layer node properties with their layer on delete
Deleting a middle layer re-renders remaining nodes by index and cuts trailing ones (`dts-splice.ts:113`), so node ids, `display-name` and labels shift to the wrong layer, also in the UI after reload.
- [x] Test: deleting layer 1 of 3 keeps layer 2's node id and `display-name` on it
Depends on: none
Status: done

### S-10 Refuse to rewrite conditional layers inside `#if` blocks
`parseDtsConditionalLayersDetailed` (`dts-conditional-layers.ts:49`) lacks the `hasPreprocessorConditional` check combos have; a rule edit or a layer delete rewrites the block and drops the directives.
- [x] Test: rules inside `#ifdef/#else` are reported and the block stays byte-identical on save
Depends on: none
Status: done

### S-11 Make Cancel revert hold-tap timing edits
For an existing preset, `HoldTapFields.svelte:111` writes timing to the draft right away (`KeyEditorHost.svelte:89`), so Cancel in the key dialog keeps it.
- [ ] Timing edits are staged like new presets and applied only on Apply
- [ ] Test: change `&mt` tapping term, Cancel, draft unchanged
Depends on: none

## Phase 2: security and deploy hardening

### S-12 Deduplicate concurrent OAuth token refreshes
Two parallel refreshes (`apps/api/src/routes/github.ts:228`) consume the single-use refresh token twice and log the user out; installation tokens already dedupe (`auth.ts:193`).
Depends on: none
Deferred: no deploy, GitHub off (S-2).

### S-13 Harden the session cap, rate limit and logout-on-authorize
Scripted logins evict other users' sessions (`sessions.ts:151`, cap 10 000); bucket pruning drops active buckets (`github.ts:84`); a cross-site GET `/github/authorize` deletes the session (`github.ts:200`).
Depends on: none
Deferred: no deploy, GitHub off (S-2).

### S-14 Fail fast on unsafe API config
Refuse `ENABLE_LOCAL` on a non-loopback `HOST` (`config.ts:62`, `keyboards.ts:51` trusts Host/Origin headers), with an explicit opt-in for the Docker setup, which binds `0.0.0.0` inside the container and publishes the port on `127.0.0.1` only; refuse `ENABLE_GITHUB` without `GITHUB_CLIENT_SECRET` (fallback HMAC key `sessions.ts:14`). Harden `isTrustedFirmwareHref` (`apps/web/src/lib/firmware-build.ts:6`) with origin parsing and `zmkBehaviorDocsUrl` with `Object.hasOwn`.
Depends on: none

### S-15 Harden the container and deploy
Node 22/24 and `USER node` in `Dockerfile`; `**/.env` in `.dockerignore` (keeps `deploy/.env` out of the build stage); healthcheck on `/health`; pin `caddy`; checksum for the compose download in `docs/deploy-vps.md`; drop Fly/Heroku leftovers (`Dockerfile:2`, `Procfile`, `config.ts:33`).
Depends on: S-2
Deferred: no deploy (S-2).

### S-16 Harden CI
Node version as in S-15; actions pinned by SHA; `persist-credentials: false`; drop the `final_refactoring` triggers.
Depends on: S-2
Deferred: no deploy (S-2).

### S-17 Self-host the web fonts
`apps/web/index.html:30` loads five families from Google; measure subset sizes first, then drop the CSP entries (`apps/api/src/index.ts:75`).
Depends on: none

### S-18 Guard the e2e folder cleanup
`e2e/global-setup.ts:32` and `global-teardown.ts:4` recursively delete whatever `E2E_ZMK_CONFIG` names; restrict it to a temp folder or a marker file and document it.
Depends on: none

## Phase 3: licences and docs

### S-19 Credit vendored third-party data
Add xkeyboard-config's `COPYING` next to `fixtures/xkb/symbols` and the embedded `system-*-symbols.ts`; credit X11 `keysymdef.h` for `data/host-symbols.json` (not covered by `data/LICENSE`); state demo layout sources and licences; extend the README credits.
Depends on: none

### S-20 Align docs with the code
ADR 0003 (OAuth state, Secure flag, 7-day cap, `git status` rule that no code runs), `running-locally.md` and `AGENTS.md` (default languages, e2e scope including that the `dev` container has no Playwright browsers, upstream-era intro), and the branding chosen in S-2.
Depends on: S-2

## Phase 4: parser robustness

### S-21 Handle remaining parse gaps
Function-like macros glued to bindings (C3), `/ {` finder hitting `#define` bodies (5 copies), whole-block rewrites dropping comments and layer bindings losing indentation, `#define` not at column 0, `#undef`, unescaped `flavor`, `&td {…}` treated as hold-tap override. Split into several steps when it comes up.
Depends on: S-3, S-4, S-5

### S-22 Fix host export details
`.klc` numpad decimal per locale (`klc-write.ts:550`); `xkb-write.ts` strips newlines in names and handles the level-3 switch.
Depends on: none

### S-25 Keep blocks the parser left alone when the user adds an entry
When the parser omits combos or conditional layers (`preprocessor_conditional`, `*_unparsed`), `ComboPanel` and `ConditionalLayers.svelte` still offer Add; the list then holds only the new entry and Save rewrites the block, dropping the `#ifdef` branches. A layer delete also leaves the omitted block's layer indices (combo `layers`, rule `if-layers`/`then-layer`) pointing at the old layers while the bindings are remapped. Disable Add and refuse or warn on layer delete in that case, and give `preprocessor_conditional` a readable message in `keymap-save-warnings.ts`.
Depends on: S-10

### S-26 Do not insert a duplicate hold-tap node for an override-only file
When the file only has an `&hm {…}` override for a node from an included file and the parse dropped hold-taps, adding the `&hm` preset inserts a second named node.
Depends on: S-3

### S-27 Track layer identity across rename, delete and add in one draft
The layer-delete splice matches model layers to nodes by `layer_names`; a rename plus a delete, or a delete plus an add, in one draft falls back to matching by position and moves node ids and `display-name` to the wrong layer. Needs a per-layer node id in the model, kept through the web app and draft storage.
Depends on: S-9

### S-28 Read layer `bindings` with several `<…>` groups
`DtsLayerNode` keeps one `bindingsInterior`, so a layer written as `bindings = <…>, <…>;` reads short and fails the key-count check. An edited `sensor-bindings` list also rewrites every layer's statement as one merged group.
Depends on: S-4

## Phase 5: code quality

### S-23 Remove test-only and dead code from product sources
Harness components, `*ForTests` exports, `with-key-edit-session.svelte.ts`, optional methods for test doubles (`publish-keymap.ts:34`), unused `_saveMeta`, DEV-guard the seven production `console` calls, give the host-settings catch in `_migrateSessionIdentity` its own message instead of `DRAFT_SAVE_FAILED`, and make both migrate catches append to the notice as `_flushPersist` does, no undo step for an Apply without changes.
Depends on: none

### S-24 Deduplicate core helpers and guard embedded data
One `TextEdit`/`insertAtLine`/`contentIndent`, one block-removal helper, one `escapeRegExp` (`dts-scan.ts:70`, `xkb-symbols.ts:49`), one root-node finder; a generator script or sync test for every `system-*-symbols.ts`; replace the hand-kept `GETTER_NAMES` list in `assign-api.ts`.
Depends on: S-21

## Phase 6: loading without `info.json`

### S-29 Show why the Local source failed to load
When `zmk-config/config` has a `.keymap` but neither `info.json` nor `<name>.json`, `GET /layout` returns 404 and the promise in `KeyboardPicker.svelte` (the `source === 'local'` effect) rejects unhandled. The picker then stays on Demo without a message. Either show the error with the file names it looked for, or infer a layout as Clipboard does (`loadKeyboardBundle` with `infoJson: null`) and show the inferred-layout warning.
- [ ] A Local load failure shows a message naming `config/info.json` and `config/<name>.json`
- [ ] No unhandled rejection in the console
Depends on: none

### S-30 Offer a bundled demo layout when the paste has no `info.json`
Clipboard without `info.json` draws a flat inferred grid. When the key count matches a Demo keyboard from `catalog.json`, offer its layout (e.g. Sofle, 60 keys), loaded through `apps/web/src/lib/demo/` per AGENTS.md invariant 4.
- [ ] Pasting a 60-key Sofle `.keymap` without `info.json` offers the Sofle layout
- [ ] Picking it draws the Sofle geometry; declining keeps the inferred grid
Depends on: none
Kind: decision (whether to match by key count, by a user pick, or both)

### S-31 Mark the keys that press a knob
A knob press is a normal matrix key, so the board draws it as a plain keycap, and nothing connects it to the turn bindings in the encoder strip above the board. The layout's `sensors` entries name the encoders but not their press key, so the press position needs a source: an optional key index per sensor in `info.json`, or a user pick that is stored with the layout.
- [ ] The press key of each encoder shows a knob marker on the board
- [ ] Hovering a turn in the encoder strip highlights the matching press key, and the other way round
- [ ] A layout without press positions draws as before
Depends on: none
Kind: decision (where the press position comes from), then code

## Phase 7: from editor to keyboard

### S-32 Build the firmware locally in Docker
The `firmware` service in `compose.local.yml` runs `docker/zmk-build.py` in `zmkfirmware/zmk-build-arm:stable` and builds every `build.yaml` target of the mounted zmk-config into `FIRMWARE_DIR`. The GitHub Actions build in the zmk-config stays as it is.
- [x] `run --rm firmware` writes one `.uf2` per `build.yaml` target
- [x] `run --rm firmware sofle_left` builds only that target
- [x] A second run without `west.yml` changes skips `west update`
Depends on: none

### S-34 Run the firmware build as a server inside the compose network
`docker/zmk-build.py --serve` answers `POST /build` (202, or 409 while a build runs) and `GET /status` (state, log tail, built files). The `firmware-runner` service starts with `up` and publishes no port; only the `app` container reaches it.
- [x] `POST /build` starts a build; `GET /status` reports `running`, then `success` with the file names
- [x] A second `POST /build` during a build returns 409
- [x] `run --rm firmware` still builds from the command line
Depends on: S-32

### S-35 Proxy the build through the API's local adapter
`POST /firmware/build` and `GET /firmware/status` forward to `FIRMWARE_RUNNER_URL` behind the same loopback and CSRF guard as `/keymap`.
- [x] 404 when `ENABLE_LOCAL` is off or `FIRMWARE_RUNNER_URL` is empty
- [x] 403 for a non-loopback Host, and for a POST with a foreign Origin
- [x] The runner's 202/409 and body pass through; an unreachable runner gives 502
Depends on: S-34

### S-36 Start the build from the editor
A **Build firmware** button beside **Write files** on the Local source starts the build, polls the status while it runs, and shows the result with the log behind a disclosure.
- [x] Hidden when the API answers 404 on `/firmware/status`
- [x] Disabled while the draft has unwritten changes, with a hint to write files first
- [x] After a successful build the built file names show
Depends on: S-35
