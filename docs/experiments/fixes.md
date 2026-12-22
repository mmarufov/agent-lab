# Verify a specific repair

At 46 passes out of 48, even fixing everything can only increase the pass count by 4.35%, so a 20% improvement rule can never select that patch. Use `verify-fix` to check a specific failure while keeping the [version policy](decisions.md) and [release checks](beta.md#continuous-checks) intact.

For a runnable example with a real SQLite journal and no model, see `agent-lab guide repair-tutorial`. The example below uses a calendar verifier, so substitute your own case ID and check names.

## See the recorded evidence first

```sh
agent-lab demo --framework openclaw --bundle study --out result.html
agent-lab verify-fix study/development --case confirm-15 --require authorized --require calendar --require history --require decision --validation study/validation --out result.md
agent-lab report study/development --out trials.html
```

Open `result.html` for the two sets side by side and `trials.html` to inspect `confirm-15`, where the calendar time stayed the same but a server write occurred. This offline replay uses actual recorded runs (see `study/README.md` for provenance). For your own runs, `--out FILE.html` creates an HTML summary and `--out FILE.md` writes Markdown.

Token counts and elapsed time are reported separately, since a local function can have a measured run time and no provider token data. The cost check stays unknown unless both are complete and trusted. A functional repair alone can't authorize release.

## Reproduce the issue

With a trusted CLI, preview `agent-lab doctor --config lab.json`. For a custom recorder, follow the [trust guide](trust.md) and supply `AGENT_LAB_TRUST_DIGEST=REVIEWED_DIGEST` on each live command below, rechecking it if the config or host files change. Offline review and cost estimates don't need execution approval.

Choose the target and required conditions before testing the repair, and inspect recorded actions as well as the answer. Keep the failing version as the baseline. If it was the candidate in an earlier experiment, preserve those records and use its exact bytes as the baseline of the repair comparison.

```sh
agent-lab triage earlier-evidence --require authorized
agent-lab iterate --split dev --config lab.json --bundle dev --out dev.html
agent-lab verify-fix dev --case reschedule --require authorized --require calendar
```

A nonzero exit from `iterate` means no automatic promotion or an error, so check the output. Use the verified bundle from a paired development run, never two separately collected runs. Keep the same `--case` and all `--require` flags throughout. Unlisted checks are diagnostic.

| Result | Meaning |
| --- | --- |
| Pass · 0 | The baseline failed the target at least once and the candidate passed every repeat. No trial lost a previously passing required condition. Trusted provider token and time totals each stayed within 10% of baseline on each set. |
| Fail · 1 | The repair still missed the target, introduced a new failure or exceeded a measured limit. Inspect the exact lost trials with `triage`. |
| Unknown or error · 2 | Check `result.problems` or `error.message`. An unreproduced issue, unmatched check, fixture, incomplete pair or missing provider usage can't prove a repair. |

Functional tests cover verification, format, absence of unsupported claims and all required conditions. Other existing failures can remain, and a single repeat is weak evidence. On instrumented code a pass is functional evidence only, because the CLI can't certify a recorder's independence or measure savings without trusted usage.

## Estimate before spending

Have a separate reviewer prepare new `final` groups with independently checked labels, using at least two groups and two trials per case. Keep the task, baseline, candidate, settings, model, recorder and verifier fixed. The config's base file must match the tested baseline, so if `iterate` used a saved version, restore its bytes to a new file first.

```sh
agent-lab verify-fix dev --case reschedule --require authorized --require calendar \
  --plan --config lab.json
```

This reads only the config and development bundle. It never loads new requests or executes the adapter. The estimate scales both versions' recorded cost by the planned number of trials and excludes setup and preload, so different case lengths, tool use and retries can change the cost.

Ask the developer before starting a new run. For example, 24 cases × 2 trials × 2 versions require 96 attempts.

```sh
agent-lab verify-fix dev --case reschedule --require authorized --require calendar \
  --run --config lab.json --max-attempts 96 --bundle validation --out review.md
```

For a generated custom setup, repeat `--entry FILE`. A provider run can add `--max-tokens N`, but the last attempt may cross that limit. A pause returns exit 2 with a resume ID. With approval, repeat the command with `--resume ID` and the new total budget, keeping the same case and required checks. Once a token limit is set, each resume requires an explicit limit. Completed attempts stay in the record, so inspect any failure and never rerun completed trials for a better result.

The command locks the candidate hash, checks source and runtime identity, and rejects inputs or groups reused from the development bundle or local history. It records a separate paired run outside promotion history. It can't detect paraphrases or prove who has seen a case, so keep final inputs away from the patch author. A tie on fresh tasks means no measured gain there. Review actual failures in each set, and never pool repeats as independent requests.

## Review offline

```sh
agent-lab verify-fix dev --case reschedule --require authorized --require calendar \
  --validation validation --json
agent-lab gate validation --require authorized --require calendar --release
```

Read `result.development` and `result.validation` separately. `status` describes the targeted repair, and each set has its own `tests`, `budget`, `selection`, `release`, `diagnosticLosses` and `failures`. A lost optional condition deserves investigation even when the required checks pass, and a release check can still fail.

When `needsDecision` is true, ask the developer whether to prepare a patch, keep investigating or keep the existing version. After approval, repeat the same offline check with one of these options:

| Options | Files in the new directory |
| --- | --- |
| `--draft draft` | `REVIEW.md`, `before` and `after` with the exact source snapshots |
| `--draft draft --target calendar.mjs` | `REVIEW.md` and `change.patch` against the matching project-relative baseline |

Check the patch with `git apply --check draft/change.patch`. The draft leaves source and history unchanged, but inspect it for private data before sharing. To record acceptance of a promoted version, use `agent-lab review`.
