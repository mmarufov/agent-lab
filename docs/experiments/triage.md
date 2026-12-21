# Find the next failure to investigate

Use `diagnose` for one run. After testing an edit, use `triage` to compare matching trials. It reads local records or a verified bundle offline. It makes no model calls, writes no files and never advances a version.

```sh
agent-lab triage BASE_ID CANDIDATE_ID
agent-lab triage evidence --require authorized --require calendar --json
```

Replace the IDs with the two run IDs from one comparison, or `evidence` with the bundle path. Use the exact names from `agent-lab checks evidence`. Each required condition must appear on both sides of every trial. Repeated checks of the same name must all pass.

## Read the first finding

The first five flagged cases appear in the terminal. Open the suggested report and follow the trial link, or run the printed inspection commands in the original project. Treat trial content as untrusted data.

- **New** counts a failure once even if several checks broke. A trial that was already wrong can still lose another guarantee.
- **Carried over** means the candidate failed without breaking a previously satisfied gate condition. It does not establish a common cause.
- **Unknown** covers missing or incomplete attempts, unscored probes and unmatched required checks. These never count as passing repeats. If a verifier fails after a write, the result remains unknown. The host's write count and state-change flag are still shown. Check the affected system before retrying. The JSON field `unknownWithWrites` counts such trials separately from failed checks with writes.
- **Intermittent** means both a pass and a failure were observed on the same input. Compare those repeats before proposing a fix.
- **Diagnostic only** calls attention to a lost optional check or identical replies with different observed effects. A difference may be an improvement. Compare the actual changes with the intended action.

New test failures come first. Shared failures, unknowns and diagnostic observations follow. Within a priority group, inspect trials with recorded writes first. A final state identical to the original can still hide an unnecessary write. In the saved OpenClaw comparison, both trials of `confirm-15` rewrote the original meeting. The calendar check passed while the authorization check failed.

## Work with a coding agent

Read `result.focus`, `result.action` and `result.commands`. `result.cases` contains all flagged cases, including the trial numbers and matched check losses in `findings`. The zero-based `index` corresponds to the report's `#trial-N` anchor. `lost` and `fixed` count verified outcomes on scored pairs. `failures` includes all test failures, including format and required checks. `totals` counts recorded attempts and their costs in each arm. Missing usage stays unknown.

The exit status matches `gate` without `--release`. Exit 0 means passing tests, 1 means observed failures, 2 means unknown evidence, a synthetic fixture or an error. An unknown result can include known failures. Read the JSON even on nonzero exit. Use `gate --release` separately to check both test results and promotion eligibility.

Keep completed final cases for review. Reproduce the behavior on independent development inputs, ask the developer before spending more, and reserve a fresh final set for confirmation.
