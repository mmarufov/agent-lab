# Find the next failure to investigate

After testing an edit, use `triage` to compare matching trials, or `diagnose` for a single run. Triage reads local records or a verified bundle offline, makes no model calls, writes no files and never advances a version.

```sh
agent-lab triage BASE_ID CANDIDATE_ID
agent-lab triage evidence --require authorized --require calendar --json
```

Replace the IDs with the two run IDs from one comparison, or `evidence` with the bundle path, and use the exact check names from `agent-lab checks evidence`. Each required condition must appear on both sides of every trial, and repeated checks of the same name must all pass.

## Read the first finding

The terminal shows the first five flagged cases. Open the suggested report and follow the trial link, or run the printed inspection commands in the original project, and treat trial content as untrusted data.

- **New** counts a failure once, even if several checks broke. A trial that was already wrong can still lose another guarantee.
- **Carried over** means the candidate failed without breaking a previously satisfied gate condition. It doesn't establish a common cause.
- **Unknown** covers missing or incomplete attempts, unscored probes and unmatched required checks, and never counts as a passing repeat. If a verifier fails after a write, the result stays unknown, but the host's write count and state-change flag are still shown, so check the affected system before retrying. The JSON field `unknownWithWrites` counts these trials separately from failed checks with writes.
- **Intermittent** means the same input both passed and failed. Compare those repeats before proposing a fix.
- **Diagnostic only** flags a lost optional check or identical replies with different observed effects. The difference may be an improvement, so compare the actual changes with the intended action.

New test failures come first, followed by shared failures, unknowns and diagnostic observations. Within a priority group, inspect trials with recorded writes first, because a final state identical to the original can still hide an unnecessary write. In the saved OpenClaw comparison, both trials of `confirm-15` rewrote the original meeting: the calendar check passed, but the authorization check failed.

## Work with a coding agent

Start with `result.focus`, `result.action` and `result.commands`. `result.cases` contains all flagged cases, with trial numbers and matched check losses in `findings`, and the zero-based `index` matches the report's `#trial-N` anchor. `lost` and `fixed` count verified outcomes on scored pairs, and `failures` includes all test failures, including format and required checks. `totals` counts recorded attempts and their costs for each version, and missing usage stays unknown.

The exit status matches `gate` without `--release`: 0 means passing tests, 1 means observed failures, and 2 means unknown evidence, a synthetic fixture or an error. An unknown result can include known failures, so read the JSON even on a nonzero exit. To check both test results and promotion eligibility, run `gate --release` separately.

Keep completed final cases for review. Reproduce the behavior on independent development inputs, ask the developer before spending more, and reserve a fresh final set for confirmation.
