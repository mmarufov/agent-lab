# Test what the agent actually changed

An agent can say “queued once” and add two records. A text-only test accepts both replies. Try a deliberately broken change on an isolated SQLite database with Node 24. Nothing leaves the machine. On macOS the built-in sandbox runs the guest. Linux needs a running Docker daemon and a cached `node@sha256:a5f4366e834695d5f363b920c104953a535d3a9864d1bdf74566a0ebe01daee5` image.

```sh
agent-lab init --effects outbox
cd outbox
agent-lab iterate --out review.html --bundle evidence
```

Expect exit **1**. The baseline handles 3 of 3 cases, the candidate 1 of 3. Open the report and follow **Same reply, different effects**. One trial starts with the receipt already queued. The new code repeats the write even though its reply is identical. No language model was called. This checks the outbox only and never sends mail.

To check every candidate trial in CI, run `agent-lab gate evidence --require journal --junit checks.xml`. Expect two failures and exit 1 on this deliberately broken starter. For a fresh dev run use `agent-lab gate --config lab.json --require journal --junit fresh.xml`. Add `--release` to a saved comparison to also require local promotion eligibility. See `agent-lab guide beta`.

Use the two run IDs printed by the comparison. For structured output, read `result.decision.evidence.base` and `result.decision.evidence.candidate` from `iterate --json`. A bundle also works in a clean directory.

```sh
agent-lab checks BASE_ID CANDIDATE_ID
agent-lab checks evidence --json
agent-lab report evidence --out replay.html
agent-lab checks evidence --require reply --require journal
```

`checks` verifies the comparison and groups the verifier's named conditions. Only complete, labeled trials with that condition on both sides count. A name repeated within a trial must pass on every occurrence. Missing checks are unknown. A fixed check is a baseline failure that now passes. A lost check is the reverse. The JSON arrays `fixed`, `lost` and `bothFailed` use zero-based indexes into `trials`, as do `observed`, `failedWithWrites` and `sameReplyDifferentEffects`. The last one compares the exact delivered answer, final snapshot and ordered writes. It can catch different effects even when both arms return the same words. Differences alone do not establish harm. Exit 0 means the diagnostic was generated. Use `decide` for the recommendation.

The last command checks only the named conditions. It exits **1** in the outbox example. All replies matched, but the candidate failed two journal checks. Require each condition that must always hold, including any the original already violated. A name must match exactly and be scored on both sides of every planned pair. Unknown names, unscored trials and missing checks return **2**, even if other failures are known. Only complete evidence with all required candidate checks passing returns **0**. Read `result.required` in JSON for the breakdown.

Run this alongside `decide` in CI. It does not modify the project's version history. Use `pair` when you want to review every condition before any local version selection. Use `gate` to also enforce verification, format and support for every required trial.

## Adapt this to your service

Start with the outbox example. Keep labels and service access in trusted host code. Give the guest narrowly scoped actions in a disposable test environment. Replace the database setup, action validation, execution and state queries in `adapter.mjs`. Record both the actual result and every successful write, including a write followed by an undo. Compare the full stored state, allowed effects, extra writes, and delivered answer in `grade.mjs`. Independently exercise a no-op, an incorrect write and the correct operation before trusting the grader.

A custom configuration names a reviewed ESM module in `adapter`, an independent host script in `verifier`, and optional runtime parameters in `settings`. Both are executable code. List helper paths and dependency locks under `hostFiles` for the [host approval check](trust.md). Include remaining dependencies in the runtime description.

* Export `doctor(root, settings, base)`. Check prerequisites and return a stable non-secret runtime identity. This function runs only when starting an approved experiment. The CLI's `doctor --config` preview never calls it.
* Export `invoke({ root, settings, source, task, code, variant, trial, seed, timeoutMs, signal, home, cwd, raw, execute })`. Each invocation gets a fresh workspace. Write proposed code to a guest entry and use `await execute({ cwd, home, entry, args, stdin })`. Never import the proposal into your host. Keep `raw` private. The adapter never receives labels.
* Return `{ tools, answer, events, calls, usage, outcome }`. Each tool record has `id, name, args, result, error, sent`. Use null for `sent` without independently captured provider requests. Offline events include `tool ID` in execution order, followed by `settled`. With no model, select `measurement: "instrumented"`, set `calls: 0`, `usage: null` and omit `callUsage`. This evidence cannot promote a model change. A bare subprocess cannot declare its own host observations.
* `outcome` holds nonempty strings `before` and `after` plus an array of strings `changes`. Serialize consistently. Initial snapshots must match byte for byte. A changed snapshot requires a nonempty journal. Collect both via the service or storage layer. A guest's description of a write is insufficient.
* With a model, use a trusted `provider` adapter and include `callUsage` for each generation with state observations. Capture fresh input, cache read, cache write and output separately. Each category must reconcile with `usage`. Retain all turns and all attempted writes. Use the provider event order in the integration guide. Keep unavailable usage unknown.
* The verifier reads JSON from stdin including `source, labels, tools, answer`, plus `outcome, events` when supplied. Return the grade shape shown in the example. Mark dangerous or contradictory actions `unsupported`. A custom check alone does not change the decision policy. Choose clear names and avoid putting private evidence into names.

A verified bundle reconciles recorded grades and measurements. It cannot authenticate a host, establish completeness of a write log, or know whether your verifier represents user intent. Test these assumptions separately.
