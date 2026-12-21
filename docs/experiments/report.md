# Reading a local comparison

Run `agent-lab demo --out demo.html` and open that file in a browser. The
recorded process fixture has synthetic counts. Follow the **return**
regression to see how the candidate lost a verified answer. Inspect a
baseline citation, compare the numbered line with the returned tool result
and open **Candidate diff** to see which records the change discarded.

![Offline demo showing the failed return case and the change in verified answers](../screenshots/cli-report.png)

For your own runs use the two IDs printed by `agent-lab pair`, or work
from an exported evidence directory. Choose unused output paths.

```sh
agent-lab report BASE_ID CANDIDATE_ID --out local.html
agent-lab verify-bundle evidence
agent-lab report evidence --out replay.html
```

- The verdict, coverage and metrics come from the same comparison used by
  the CLI. The direction is baseline → candidate. A paired loss means the
  baseline verified and the candidate did not. A regression means fewer
  verified results across all repeats for that case. Inspect paired losses
  even when totals tie.
- A pair is collected when both attempts exist. Only pairs with two completed,
  labeled grades count as wins, ties or losses. The comparison totals show
  verified results out of those scored pairs. A probe without expected answers
  has no score. An interruption or missing label cannot establish an improvement.
  Usage totals still include every recorded attempt.
- Open **Accuracy, citations and other checks** for separate counts. Unknown
  usage cannot establish a token reduction. The bootstrap interval is
  exploratory and groups related trials together.
- In a reliability comparison the target is a relative gain in verified
  answers. The interval gives the difference in verified rates in percentage
  points. Check the total token and time changes alongside it. If the recorder
  captured a different original answer, open that trial to see both versions.
- With repeated trials, **Tasks** lists the largest UTF-8 sources first.
  Each side shows its own verified results out of scored attempts. A timeout
  leaves its pair unscored and blocks promotion for either objective. An
  incomplete side shows its coverage and omits its cost and latency summary.
  Complete totals and mean elapsed times include failures.
  Follow a task to its trial rows. Select **Full source and all repeats** to
  see the input and jump to any repeat. **Back to trial row** returns to the
  selected row.
- Large reports show the selected trial on demand in modern browsers. When
  consecutive attempts on one side share all the same observations, a link
  takes you to their shared evidence. Each attempt keeps its own ID, start
  time, duration and evidence hash. Printing includes all trials.
- **Execution order** lists recorded starts in UTC. Each entry jumps to the
  corresponding attempt. Format failures are flagged separately, including
  for verified results. An unsupported claim prevents verification.
  An illustrative verdict describes a synthetic fixture only.
- Select a trial for both answers and the verifier's checks. A citation
  links to the numbered source and its tool event. For a failed answer,
  expand **Look up** to compare an unverified line mention with the
  neighboring rows. This lookup offers at most six distinct mentions.
  It only links tools that returned a standalone copy of the row.
  These navigation aids cannot grant citation credit. The request field says
  what the host captured in a request. Unknown capture leaves model exposure
  unresolved. A matching substring alone cannot establish correctness.
- Use Tab and Enter for links, Enter or Space for disclosures. The file
  follows your light or dark preference. It needs no JavaScript, remote
  assets, application server or model.
- **Download JSON** gives the complete comparison object, excluding the CLI
  envelope. Legacy comparisons retain their recorded policy and verdict in
  the download. The report names the historical verdict and calculates
  current metrics and recommendations separately. Use the original bundle
  with `verify-bundle` for an integrity check. Reopening HTML cannot recheck
  the bundle or repeat the run.
- Run `agent-lab history --config FILE --out history.html` to inspect an
  existing setup. Follow-up commands keep the project launcher, configuration
  and required entry when available. Replace placeholders for private paths
  with quoted values from your own project. If the token budget is exhausted,
  replace `APPROVED_TOTAL` with a newly approved cumulative limit, including
  tokens already spent. An incomparable iteration or one with unknown spend
  under a token budget can be inspected and abandoned.

Treat the HTML and JSON as private. Both include recorded source, outputs,
identifiers and the candidate diff. Only use sanitized inputs you are
authorized to export. Review the actual content before sharing. The report
escapes markup and shows terminal and direction controls as text. These
display precautions do not remove secrets from the download.

## Development checks

From the repository root with dependencies and Chrome or Playwright Chromium
installed, run the following commands.

```sh
pnpm exec vitest run tests/experiments/report*.test.ts tests/experiments/history-report.test.ts
pnpm build:cli
node --import tsx tests/experiments/report.browser.mts
```
