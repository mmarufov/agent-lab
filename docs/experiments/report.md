# Reading a local comparison

The HTML report shows the answers, tool calls, citations, costs and candidate
diff behind a comparison. To try it, run `agent-lab demo --out demo.html` and
open the file in a browser. The recorded process fixture has synthetic
counts. Follow the **return** regression to see how the candidate lost a
verified answer. Inspect a baseline citation, compare the numbered line with
the returned tool result, and open **Candidate diff** to see which records
the change discarded.

![Offline demo showing the failed return case and the change in verified answers](../screenshots/cli-report.png)

For your own runs, use the two IDs printed by `agent-lab pair` or an exported
evidence directory, and choose unused output paths.

```sh
agent-lab report BASE_ID CANDIDATE_ID --out local.html
agent-lab verify-bundle evidence
agent-lab report evidence --out replay.html
```

- The verdict, coverage and metrics come from the same comparison the CLI
  uses, read as baseline → candidate. A paired loss means the baseline
  verified and the candidate didn't, while a regression means fewer verified
  results across all repeats of a case. Inspect paired losses even when
  totals tie.
- A pair is collected when both attempts exist, but only pairs with two
  completed, labeled grades count as wins, ties or losses, and the comparison
  totals show verified results out of those scored pairs. A probe without
  expected answers has no score, and an interruption or missing label can't
  establish an improvement. Usage totals still include every recorded
  attempt.
- Open **Accuracy, citations and other checks** for separate counts. Unknown
  usage can't establish a token reduction. The bootstrap interval is
  exploratory and keeps related trials together.
- In a reliability comparison, the target is a relative gain in verified
  answers, and the interval gives the difference in verified rates in
  percentage points. Check the total token and time changes alongside it. If
  the recorder captured a different original answer, open that trial to see
  both versions.
- With repeated trials, **Tasks** lists the largest UTF-8 sources first, and
  each side shows its own verified results out of scored attempts. A timeout
  leaves its pair unscored and blocks promotion for either objective. An
  incomplete side shows its coverage but no cost or latency summary, while
  complete totals and mean elapsed times include failures. Follow a task to
  its trial rows, select **Full source and all repeats** to see the input and
  jump to any repeat, and use **Back to trial row** to return to the selected
  row.
- In modern browsers, large reports show the selected trial on demand. When
  consecutive attempts on one side share all the same observations, a link
  takes you to their shared evidence, but each attempt keeps its own ID,
  start time, duration and evidence hash. Printing includes all trials.
- **Execution order** lists recorded starts in UTC, and each entry jumps to
  its attempt. Format failures are flagged separately, even on verified
  results. An unsupported claim prevents verification. An illustrative
  verdict describes a synthetic fixture only.
- Select a trial for both answers and the verifier's checks. A citation links
  to the numbered source and its tool event. For a failed answer, expand
  **Look up** to compare an unverified line mention with the neighboring
  rows. The lookup offers at most six distinct mentions and links only tools
  that returned a standalone copy of the row. None of these navigation aids
  can grant citation credit. The request field says what the host captured in
  a request, so an unknown capture leaves model exposure unresolved. A
  matching substring alone can't establish correctness.
- Use Tab and Enter for links, and Enter or Space for disclosures. The file
  follows your light or dark preference and needs no JavaScript, remote
  assets, application server or model.
- **Download JSON** gives the complete comparison object without the CLI
  envelope. Legacy comparisons keep their recorded policy and verdict in the
  download, and the report names the historical verdict while calculating
  current metrics and recommendations separately. For an integrity check, run
  `verify-bundle` on the original bundle, because reopening the HTML can't
  recheck the bundle or repeat the run.
- Run `agent-lab history --config FILE --out history.html` to inspect an
  existing setup. Its follow-up commands keep the project launcher,
  configuration and required entry when available. Replace placeholders for
  private paths with quoted values from your own project. If the token budget
  is exhausted, replace `APPROVED_TOTAL` with a newly approved cumulative
  limit that includes tokens already spent. An incomparable iteration, or one
  with unknown spend under a token budget, can be inspected and abandoned.

Treat the HTML and JSON as private, since both include the recorded source,
outputs, identifiers and candidate diff. Only use sanitized inputs you're
authorized to export, and review the actual content before sharing. The
report escapes markup and shows terminal and direction controls as text, but
these display precautions don't remove secrets from the download.

## Development checks

From the repository root, with dependencies and Chrome or Playwright Chromium
installed, run:

```sh
pnpm exec vitest run tests/experiments/report*.test.ts tests/experiments/history-report.test.ts
pnpm build:cli
node --import tsx tests/experiments/report.browser.mts
```
