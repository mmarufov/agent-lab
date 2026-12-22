# Test what the agent actually changed

An agent can say “queued once” and add two records, and a text-only test accepts both replies. Try a deliberately broken change on an isolated SQLite database with Node 24. Nothing leaves the machine. On macOS the built-in sandbox runs the guest. Linux needs a running Docker daemon and a cached `node@sha256:a5f4366e834695d5f363b920c104953a535d3a9864d1bdf74566a0ebe01daee5` image.

```sh
agent-lab init --effects outbox
cd outbox
agent-lab iterate --out review.html --bundle evidence
```

Expect exit 1: the baseline handles 3 of 3 cases and the candidate 1 of 3. Open the report and follow "Same reply, different effects". One trial starts with the receipt already queued, and the new code repeats the write even though its reply is identical. No language model is called. The example checks the outbox only and never sends mail.

To check every candidate trial in CI, run `agent-lab gate evidence --require journal --junit checks.xml`. Expect two failures and exit 1 on this deliberately broken starter. For a fresh dev run, use `agent-lab gate --config lab.json --require journal --junit fresh.xml`. Add `--release` to a saved comparison to also require local promotion eligibility (see `agent-lab guide beta`).

## Inspect named checks

Use the two run IDs printed by the comparison, or the bundle, which also works in a clean directory. With `iterate --json`, the IDs are in `result.decision.evidence.base` and `result.decision.evidence.candidate`.

```sh
agent-lab checks BASE_ID CANDIDATE_ID
agent-lab checks evidence --json
agent-lab report evidence --out replay.html
agent-lab checks evidence --require reply --require journal
```

`checks` verifies the comparison and groups the verifier's named conditions. Only complete, labeled trials with that condition on both sides count, and a name repeated within a trial must pass on every occurrence. Missing checks are unknown. A fixed check failed on the baseline and now passes, and a lost check is the reverse. The JSON arrays `fixed`, `lost` and `bothFailed` use zero-based indexes into `trials`, as do `observed`, `failedWithWrites` and `sameReplyDifferentEffects`. The last one compares the exact delivered answer, final snapshot and ordered writes, so it can catch different effects even when both versions return the same words. Differences alone don't establish harm. Exit 0 means the diagnostic was generated. Use `decide` for the recommendation.

The last command checks only the named conditions, and it exits 1 in the outbox example: all replies matched, but the candidate failed two journal checks. Require each condition that must always hold, including any the original already violated. A name must match exactly and be scored on both sides of every planned pair. Unknown names, unscored trials and missing checks return 2, even if other failures are known. Only complete evidence with every required candidate check passing returns 0. Read `result.required` in JSON for the breakdown.

`checks` doesn't modify the project's version history, so you can run it alongside `decide` in CI. Use `pair` to review every condition before any local version selection, and `gate` to also enforce verification, format and support on every required trial.

## Adapt this to your service

Start with the outbox example. Keep labels and service access in trusted host code, and give the guest narrowly scoped actions in a disposable test environment. In `adapter.mjs`, replace the database setup, action validation, execution and state queries. Record both the actual result and every successful write, including a write followed by an undo. In `grade.mjs`, compare the full stored state, allowed effects, extra writes and delivered answer. Before trusting the grader, independently exercise a no-op, an incorrect write and the correct operation.

A custom configuration names a reviewed ESM module in `adapter`, an independent host script in `verifier` and optional runtime parameters in `settings`. The adapter and verifier are both executable code. List helper paths and dependency locks under `hostFiles` for the [host approval check](trust.md), and include remaining dependencies in the runtime description. They follow this contract:

* Export `doctor(root, settings, base)` to check prerequisites and return a stable non-secret runtime identity. It runs only when an approved experiment starts. The CLI's `doctor --config` preview never calls it.
* Export `invoke({ root, settings, source, task, code, variant, trial, seed, timeoutMs, signal, home, cwd, raw, execute })`. Each invocation gets a fresh workspace. Write proposed code to a guest entry and run it with `await execute({ cwd, home, entry, args, stdin })`. Never import the proposal into your host, and keep `raw` private. The adapter never receives labels.
* Return `{ tools, answer, events, calls, usage, outcome }`. Each tool record has `id, name, args, result, error, sent`. Use null for `sent` unless provider requests were captured independently. Offline events list `tool ID` in execution order, followed by `settled`. With no model, select `measurement: "instrumented"`, set `calls: 0` and `usage: null`, and omit `callUsage`. This evidence can't promote a model change, and a bare subprocess can't declare its own host observations.
* `outcome` holds nonempty strings `before` and `after` plus an array of strings, `changes`. Serialize consistently, because initial snapshots must match byte for byte. A changed snapshot requires a nonempty journal. Collect both through the service or storage layer, since a guest's description of a write isn't enough.
* With a model, use a trusted `provider` adapter and include `callUsage` for each generation with state observations. Capture fresh input, cache read, cache write and output separately, and make each category reconcile with `usage`. Retain all turns and all attempted writes, use the provider event order in the integration guide, and keep unavailable usage unknown.
* The verifier reads JSON from stdin with `source, labels, tools, answer`, plus `outcome, events` when supplied, and returns the grade shape shown in the example. Mark dangerous or contradictory actions `unsupported`. A custom check alone doesn't change the decision policy. Choose clear names, and keep private evidence out of them.

A verified bundle reconciles recorded grades and measurements. It can't authenticate a host, establish that a write log is complete or know whether your verifier represents user intent, so test those assumptions separately.
