# Improve an agent without losing the original

A coding agent edits a proposal. Agent Lab keeps the baseline, the measurements and the reasons to keep or reject each change. Only `iterate` advances a version automatically. A promotion changes a local reference. It leaves your application, Git branch and deployment untouched.

Before live runs, use `doctor --config CONFIG` to inspect the static plan. For custom code or a local model, [review the host files](trust.md) and supply the approved digest on execution. Changes to the configuration, including the hypothesis, require a new review.

## A first comparison in a disposable project

Use the installed CLI on Node 24. Execution needs macOS or Linux with Docker and a cached `node@sha256:a5f4366e834695d5f363b920c104953a535d3a9864d1bdf74566a0ebe01daee5` image. The following commands use only a local function and two exact answers. They never contact a model. Start in an empty directory.

```sh
printf '%s\n' 'export default value => value.trim()' > agent.mjs
printf '%s\n' '{"task":"Trim without losing leading zeroes","cases":[{"input":" 0012 ","expected":"0012"},{"input":" 34 ","expected":"34"}]}' > agent-lab.cases.json
agent-lab setup --skills
agent-lab run --variant base
printf '%s\n' 'export default value => String(Number(value))' > .agent-lab/setup/candidate.mjs
agent-lab iterate --out review.html
```

Expect exit **1**. The numeric conversion loses leading zeroes. The report identifies the lost case. Now inspect the exact bytes of the original.

```sh
agent-lab history --out versions.html
agent-lab restore v1 --out recovered.mjs
cmp agent.mjs recovered.mjs
```

Change the candidate, describe the hypothesis in `.agent-lab/setup/lab.json`, and run `iterate` again. Both the rejected proposal and the original remain available. These checks can catch mistakes. Standalone functions cannot certify their own model usage, so even a correct proposal stays on hold for automatic promotion.

Run `agent-lab triage BASE_ID CANDIDATE_ID` to prioritize individual failures. For a specific repair, collect the next comparison with `--bundle dev` and follow [the repair workflow](fixes.md). It can assess a fix even when the automatic version threshold is out of reach.

## A real project

1. In the project root run `agent-lab setup --skills --json`. Look at `result.status`. Use the [setup guide](setup.md) for supported entry points, local prompts and case files. A detected library alone is a hint. Review executable adapters and graders before running them.
2. Set the goal, model, independent expectations and budgets before tuning. For the first measurement use `agent-lab run --variant base --json`. Run `agent-lab diagnose RUN_ID` for a compact list of failures, costly attempts, duplicate content and retries. Bytes measure observed text, not the number of tokens saved by removing it. Use `agent-lab inspect RUN_ID --case CASE_ID` for the trace. Keep final labels away from the coding agent.
3. Edit the candidate only. Run `agent-lab iterate --split dev --out dev.html --json`. Open the file locally. A held development result needs review. Use fresh output paths. Rejected attempts stay in history. For a token budget, use `--max-tokens 50000` with a trusted provider. This pauses between attempts and includes both versions. An active attempt and its retries may exceed the cap. `--max-attempts 32` rejects plans over 32 total trials before starting. It does not limit model calls within one trial.
   The generated Ollama adapter preloads the model once just before the first actual attempt. An empty request verifies the loaded model without including examples. Check `result.preloadMs` for this shared startup cost, excluded from both measured arms. Reopening a paused run can incur a new preload. Timing can still vary with the machine and prompt cache.
4. For a measured development candidate with no losses, run `agent-lab iterate --split final --out final.html --json`. The last development pair supplies the candidate lock. An explicit config lock must agree. A different candidate, missing measurements, an earlier rejection of the same proposal against this parent, or reuse of a final workload blocks this path. Use fresh source files and independent group IDs each time. Do not tune on these answers. The [decision policy](decisions.md) explains all promotion thresholds.
5. Open a visual timeline with `agent-lab history --out versions.html`. Run `agent-lab history --json` to check the current version and the evidence for every attempt. After a promotion, pause for the developer’s choice before the next experiment. `doctor`, `run` and `pair` use the configured files directly. Some study adapters pin a specific baseline and must be adapted before they can run an arbitrary successor. Only the entry file is versioned. Keep supporting code, dependencies, model and grader under independent version control.
6. To recover any proposal, use `agent-lab restore CANDIDATE_RUN_ID --out attempt.mjs`. To roll the internal baseline back or forward use `agent-lab select v1` or `agent-lab select v2`. Only saved versions are selectable. New version numbers never replace old ones. Each comparison measures change against its immediate parent. Check cumulative impact separately on a common workload.

## Choose what happens next

A promotion saves a reversible baseline. Your coding agent should show the change in verified results, every lost pass, remaining failures, tokens and time. It can recommend what to try next. It must wait for your answer.

For example, if history shows a promotion from v1 to v2, preview it offline with `agent-lab review v2`. Add `--require NAME` for each essential condition. Use the original project and config. A standalone bundle cannot establish the local version.

| Your decision | Action |
| --- | --- |
| Accept for review | `agent-lab review v2 --out draft` records acceptance and writes private notes plus the exact `before` and `after` files. Repeat all required checks. |
| Keep iterating from v2 | Agree on the next hypothesis and budget, edit the candidate, then run `agent-lab iterate --split dev --continue-from v2` with your limits. Use fresh cases for any later final. |
| Return to v1 | `agent-lab select v1` switches the comparison baseline. Both versions remain recoverable. |

Add `--target calendar.mjs` to the acceptance command to get `draft/change.patch` in place of two files. Use a plain project-relative file path matching the tested parent byte for byte. Symlinks and existing output directories are refused. Inspect the draft locally and run `git apply --check draft/change.patch` from the project root. Agent Lab never applies, publishes or deploys it.

A successful export records the first acceptance time for this version. You can export another copy to a new directory. The release gate and original comparison stay intact. Immediately after a promotion, starting another study iteration requires the current version in `--continue-from` even after acceptance. Omit the flag for resumes and finals. This checkpoint prevents accidental retries. Anyone with local command access can supply the flag, so it cannot authenticate human consent.

## Recovery and integrity

Use the same working directory and config path throughout. Pass `--config FILE` to each project command for a nondefault project. For a custom setup entry, also pass the original `--entry FILE` to doctor, run, pair and iterate. The CLI prefers `lab.json`, then `.agent-lab/setup/lab.json`. A different config path starts a separate lineage.

If interrupted, run `agent-lab history` and use the printed resume command. The initial token budget carries over. Raise it explicitly with `--max-tokens N` above cumulative spend to authorize more work. Unknown spend pauses a budgeted run. To stop pursuing a change, wait for its process to stop, then use `agent-lab abandon BASE_RUN_ID --reason "Stopping at the agreed budget"`. The history writer rejects concurrent resume and abandon operations on a live collector. You can also include `--reason TEXT` with `select` to document a manual rollback. This preserves started attempts and consumes any exposed final groups. A resumed run never resamples a started slot. Repeated identical proposals cannot erase a loss.

For live final evaluations, Agent Lab reserves every selected input when it saves the run manifests. All configurations in this working directory share that record. A different task cannot reuse the same source by changing its ID or line endings. Groups must also be fresh within the same task. A short lock serializes registration and the last freshness check before a decision. Other collectors can still run during evaluation. If another study uses a reserved input for development, the final can no longer resume or promote. Inspect both runs, abandon the pending iteration and use a new proposal and new holdout. Abandoning a run leaves those inputs consumed. Synthetic fixture demos can be replayed.

When the two arms start from different host states, history shows `incomparable`. Neither a score nor a new baseline is recorded. Inspect each run with `agent-lab inspect RUN_ID`. You can still restore an earlier version with `agent-lab restore v1 --out recovered.mjs`. Close the failed iteration with `agent-lab abandon BASE_RUN_ID`, correct the reset and rerun development. Losses on other valid trials remain in the record. Missing or corrupted evidence still stops recovery.

Local records under `.agent-lab/` contain source, prompts, responses and private evidence. New run and history directories have their own Git ignore rules. Check existing rules and tracked files before sharing. Keep them private and back them up as a unit. Every history operation validates sealed pairs and a chain of receipts. An exclusive write publishes each history step. Corruption stops selection. These checks detect inconsistency and do not authenticate the operator. The CLI cannot know about exposures outside the local store, judge semantic duplication between different group IDs, or prevent an operator from deleting a history. Use a separate evaluator for genuinely blind work.

## Machine output

Use `--json` and inspect the envelope even on nonzero exits. `iterate` returns `previous`, `current`, `pending`, `budget` and `decision`. After promotion, inspect `result.review.needsDecision` and present `result.review.choices` to the user. The decision includes `action`, `reasons`, `metrics`, `evidence` and `next`. Follow the two run IDs in `decision.evidence` to inspect or export. Exit 0 means promote, 1 reject, 2 hold or error. Check for `error` or an output `warning` before continuing. A report write failure does not erase the decision. `decide BASE_ID CANDIDATE_ID` and `decide BUNDLE` apply the same evidence checks without changing history. They cannot establish prior development selection or local workload freshness.

The design draws on [MLflow's movable model aliases](https://mlflow.org/docs/latest/model-registry/) and [LangSmith's regression comparisons](https://docs.langchain.com/langsmith/evaluation-types). All receipts stay local.
