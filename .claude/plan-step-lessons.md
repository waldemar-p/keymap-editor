# plan-step lessons for this repo

## Repo rules

- Agents cannot run the verify (no host `node_modules`, no Docker socket); the user runs `docker compose -f compose.local.yml run --rm dev sh -c 'pnpm lint && pnpm test'`.

## Candidates

- (1×) Step 2: a timing test asserts the elapsed time itself; Vitest's `{ timeout }` cannot stop a synchronous test.
