# Improve an agent without losing the original

A coding agent edits a proposal, and Agent Lab keeps the baseline, the measurements and the reasons to keep or reject each change. Only `iterate` advances a version automatically. A promotion changes a local reference and leaves your application, Git branch and deployment untouched.

Before live runs, inspect the static plan with `doctor --config CONFIG`. For custom code or a local model, [review the host files](trust.md) and supply the approved digest when you run. Changing the configuration, including the hypothesis, requires a new review.

## A first comparison in a disposable project

This example uses a local function and two exact answers and never contacts a model. You need the installed CLI on Node 24, running on macOS or on Linux with Docker and a cached `node@sha256:a5f4366e834695d5f363b920c104953a535d3a9864d1bdf74566a0ebe01daee5` image. Start in an empty directory.

```sh
printf '%s\n' 'export default value => value.trim()' > agent.mjs
printf '%s\n' '{"task":"Trim without losing leading zeroes","cases":[{"input":" 0012 ","expected":"0012"},{"input":" 34 ","expected":"34"}]}' > agent-lab.cases.json
agent-lab setup --skills
agent-lab run --variant base
printf '%s\n' 'export default value => String(Number(value))' > .agent-lab/setup/candidate.mjs
agent-lab iterate --out review.html
```

Expect exit 1: the numeric conversion loses leading zeroes, and the report identifies the lost case. Then check the exact bytes of the original:

```sh
agent-lab history --out versions.html
agent-lab restore v1 --out recovered.mjs
cmp agent.mjs recovered.mjs
```

Change the candidate, describe the hypothesis in `.agent-lab/setup/lab.json` and run `iterate` again. A standalone function can't certify its own model usage, so even a correct proposal stays on hold for automatic promotion.

Run `agent-lab triage BASE_ID CANDIDATE_ID` to prioritize individual failures. For a specific repair, collect the next comparison with `--bundle dev` and follow [the repair workflow](fixes.md), which can assess a fix even when the automatic version threshold is out of reach.

## A real project

1. In the project root, run `agent-lab setup --skills --json` and look at `result.status`. The [setup guide](setup.md) covers supported entry points, local prompts and case files. A detected library alone is only a hint, so review executable adapters and graders before running them.
2. Set the goal, model, independent expectations and budgets before tuning, and keep final labels away from the coding agent. Take the first measurement with `agent-lab run --variant base --json`. `agent-lab diagnose RUN_ID` gives a compact list of failures, costly attempts, duplicate content and retries. Its byte counts measure observed text, not the tokens saved by removing it. Use `agent-lab inspect RUN_ID --case CASE_ID` for the trace.
3. Edit only the candidate, run `agent-lab iterate --split dev --out dev.html --json` and open the report locally. A held development result needs review. Use fresh output paths. Rejected attempts stay in history.
   For a token budget, add `--max-tokens 50000` with a trusted provider. It covers both versions and pauses the run between attempts, so an active attempt and its retries can exceed it. `--max-attempts 32` rejects plans over 32 total trials before starting, but doesn't limit model calls within one trial.
   The generated Ollama adapter preloads the model once, just before the first actual attempt, with an empty request that verifies the loaded model without including examples. `result.preloadMs` reports this shared startup cost, which is excluded from both versions' measurements. Reopening a paused run can incur a new preload, and timing can still vary with the machine and prompt cache.
4. For a measured development candidate with no losses, run `agent-lab iterate --split final --out final.html --json`. The last development pair supplies the candidate lock, and an explicit config lock must agree. A different candidate, missing measurements, an earlier rejection of the same proposal against this parent, or reuse of a final workload blocks this step. Use fresh source files and independent group IDs each time, and don't tune on these answers. The [decision policy](decisions.md) explains all promotion thresholds.
5. Open a visual timeline with `agent-lab history --out versions.html`, or run `agent-lab history --json` to check the current version and the evidence for every attempt. `doctor`, `run` and `pair` use the configured files directly. Some study adapters pin a specific baseline and must be adapted before they can run an arbitrary successor. Only the entry file is versioned, so keep supporting code, dependencies, model and grader under separate version control.
6. To recover any proposal, run `agent-lab restore CANDIDATE_RUN_ID --out attempt.mjs`. To move the internal baseline back or forward, run `agent-lab select v1` or `agent-lab select v2`. Only saved versions are selectable, and new version numbers never replace old ones. Each comparison measures change against its immediate parent, so check cumulative impact separately on a common workload.

## Choose what happens next

A promotion saves a reversible baseline. Your coding agent should then show the change in verified results, every lost pass, the remaining failures, tokens and time. It can recommend what to try next, but it must wait for your answer before the next experiment.

For example, if history shows a promotion from v1 to v2, preview it offline with `agent-lab review v2`, adding `--require NAME` for each essential condition. Use the original project and config, because a standalone bundle can't establish the local version.

| Your decision | Action |
| --- | --- |
| Accept for review | `agent-lab review v2 --out draft` records acceptance and writes private notes plus the exact `before` and `after` files. Repeat every `--require NAME` from the preview. |
| Keep iterating from v2 | Agree on the next hypothesis and budget, edit the candidate, then run `agent-lab iterate --split dev --continue-from v2` with your limits. Use fresh cases for any later final. |
| Return to v1 | `agent-lab select v1` switches the comparison baseline. Both versions remain recoverable. |

Add `--target calendar.mjs` to the acceptance command to get `draft/change.patch` instead of the two files. The target must be a plain project-relative path matching the tested parent byte for byte. Symlinks and existing output directories are refused. Inspect the draft locally and run `git apply --check draft/change.patch` from the project root. Agent Lab never applies, publishes or deploys it.

A successful export records the first acceptance time for this version. You can export another copy to a new directory, and the release gate and original comparison stay intact. Right after a promotion, the next study iteration needs the current version in `--continue-from`, even after acceptance. Omit the flag for resumes and finals. This checkpoint prevents accidental retries, but anyone with local command access can supply the flag, so it can't authenticate human consent.

## Recovery and integrity

Use the same working directory and config path throughout, since a different config path starts a separate lineage. By default the CLI uses `lab.json`, then `.agent-lab/setup/lab.json`. For any other config, pass `--config FILE` to each project command. For a custom setup entry, also pass the original `--entry FILE` to doctor, run, pair and iterate.

If a run is interrupted, run `agent-lab history` and use the printed resume command. A resumed run never resamples a started slot. The initial token budget carries over. To authorize more work, raise it explicitly with `--max-tokens N` above the cumulative spend. Unknown spend pauses a budgeted run.

To stop pursuing a change, wait for its process to stop, then run `agent-lab abandon BASE_RUN_ID --reason "Stopping at the agreed budget"`. Abandoning preserves started attempts and consumes any exposed final groups, and repeating an identical proposal can't erase a loss. To document a manual rollback, add `--reason TEXT` to `select`.

For live final evaluations, Agent Lab reserves every selected input when it saves the run manifests, and all configurations in this working directory share that record. A different task can't reuse the same source by changing its ID or line endings, and groups must also be fresh within the same task. Other collectors can still run during the evaluation, and if one uses a reserved input for development, the final can no longer resume or promote. Inspect both runs, abandon the pending iteration and use a new proposal and new holdout. Synthetic fixture demos can be replayed.

When the two versions start from different host states, history shows `incomparable` and records neither a score nor a new baseline. Inspect each run with `agent-lab inspect RUN_ID`. You can still restore an earlier version with `agent-lab restore v1 --out recovered.mjs`. Close the failed iteration with `agent-lab abandon BASE_RUN_ID`, correct the reset and rerun development. Losses on other valid trials remain in the record, and missing or corrupted evidence still stops recovery.

Local records under `.agent-lab/` contain source, prompts, responses and private evidence. Keep them private and back them up as a unit. New run and history directories have their own Git ignore rules, but check existing rules and tracked files before sharing. Every history operation validates sealed pairs and a chain of receipts, and corruption stops selection. These checks detect inconsistency but don't authenticate the operator. The CLI can't know about exposures outside the local store, judge semantic duplication between different group IDs or prevent an operator from deleting a history, so use a separate evaluator for genuinely blind work.

## Machine output

With `--json`, inspect the envelope even on nonzero exits, and check for `error` or an output `warning` before continuing. Exit 0 means promote, 1 reject and 2 hold or error. `iterate` returns `previous`, `current`, `pending`, `budget` and `decision`, and the decision includes `action`, `reasons`, `metrics`, `evidence` and `next`. Follow the two run IDs in `decision.evidence` to inspect or export. After a promotion, inspect `result.review.needsDecision` and present `result.review.choices` to the user. A report write failure doesn't erase the decision.

`decide BASE_ID CANDIDATE_ID` and `decide BUNDLE` apply the same evidence checks without changing history, but they can't establish prior development selection or local workload freshness.

The design draws on [MLflow's movable model aliases](https://mlflow.org/docs/latest/model-registry/) and [LangSmith's regression comparisons](https://docs.langchain.com/langsmith/evaluation-types). All receipts stay local.
