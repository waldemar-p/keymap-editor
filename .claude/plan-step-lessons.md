# plan-step lessons for this repo

## Repo rules

- The verify is `/home/wallek/Projects/keymap-editor/scripts/verify <label> <minutes> [test name]`, called alone (no `cd`, pipe or redirect); it writes the output and the exit code to `/tmp/claude-<uid>/verify/<label>.txt` and `.exit`.

## Candidates

- (1×) Step 2: a timing test asserts the elapsed time itself; Vitest's `{ timeout }` cannot stop a synchronous test.
