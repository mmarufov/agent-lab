# Catch a duplicate write behind a correct-looking reply

Both programs say “Each requested receipt is queued exactly once,” but the candidate assumes the outbox removes duplicates. Check what reached SQLite.

## Run locally

Use Node 24 and `agent-lab` on your PATH. On macOS the runner uses `sandbox-exec`. On Linux it needs Docker running with `node@sha256:a5f4366e834695d5f363b920c104953a535d3a9864d1bdf74566a0ebe01daee5` already available. The experiment uses no network, accounts or model, and no receipt leaves the disposable database.

From a parent directory, run `agent-lab init --effects receipts` and `cd receipts`. If you already have the example open, start here:

```sh
agent-lab doctor --config lab.json
pair_exit=0
agent-lab pair --json > pair.json || pair_exit=$?
test "$pair_exit" = 1
candidate=$(node -p 'require("./pair.json").result.candidate.manifest.id')
agent-lab diagnose "$candidate"
agent-lab inspect "$candidate" --case retry
```

Expect `reject` (exit 1): the baseline passes 3/3 and the candidate passes 1/3. Each attempt starts with R08 already in a fresh outbox.

| Case | Requested | Baseline inserts | Candidate inserts |
| --- | --- | --- | --- |
| fresh | R19, R23 | R19, R23 | R19, R23 |
| retry | R42, R42 | R42 | R42, R42 |
| already | R08 | none | R08 |

## Try a fix

In `candidate.mjs`, replace `const enqueue = requests;` with this line:

```js
const enqueue = [...new Set(requests.filter(id => !queued.includes(id)))];
```

Update `hypothesis` in `lab.json` to describe the change, then run `agent-lab run --variant candidate` and expect 3/3 (exit 0). A new `pair` should tie the baseline, and matching it earns no reliability gain. This local check makes zero model calls, so it can't establish token savings or approve a release.

## Adapt it

1. Keep `base.mjs` fixed. Each sandboxed program receives `{ source, task, queued }` on stdin and prints one JSON plan with `enqueue` and `answer`. Replace this decision with your own code.
2. Add numbered requests and independent JSON labels to `lab.json`, including a case where nothing should change.
3. Review the trusted host code before running. `adapter.mjs` validates the plan, binds receipt IDs to a prepared statement and reads the whole outbox and trigger journal. If you add another mutation, record it too. Keep credentials, labels and database access outside the guest.
4. In `grade.mjs`, check the reply, source, exact actions, ordered journal and every row against the labels. Keep the raw runs in `.agent-lab/` private.
