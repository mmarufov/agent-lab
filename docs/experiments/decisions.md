# How Agent Lab selects the next version

Updating the local baseline is a separate decision from the experiment
comparison, which answers a question about two measured runs. A change that
swaps a successful trial for a failed one can leave every task's total
unchanged, so automatic selection checks the individual pairs as well.

| Action | What to do |
| --- | --- |
| `promote` | Keep the original version and use the candidate as the next local baseline. Ask the developer whether to prepare a draft, keep testing or switch back. |
| `reject` | Keep the baseline. Inspect the first lost trial in `evidence.focus` when present, and turn the failure into a regression test. |
| `hold` | Keep the baseline. Resolve incomplete measurements, run more independent cases, or confirm a development result on unseen tasks. |

A developer can accept a measured gain for code review even if some tests still
fail. Use [review](iteration.md#choose-what-happens-next) for that decision. A
release still requires every required condition and the promotion policy to
pass. The gate counts a failure as new if a previously passing condition broke,
even on a trial that already failed another condition, and treats a missing
required check as unknown.

A strong baseline can leave too little headroom to reach the growth target. For
a narrow repair, use [verify-fix](fixes.md): it checks the selected case, new
failures and measured overhead without selecting a version, and the developer
decides whether to prepare the patch.

## What earns promotion

1. Recompute the comparison from both sealed runs; any discrepancy is an error.
   The ordinary [comparison rules](cli.md) must already give a `ship` verdict.
2. Require a locked final pair, a trusted provider recorder, at least two
   independent groups and at least two trials per task. Every attempt must
   finish with positive token and elapsed time measurements.
3. Preserve every previously verified and every previously correct answer
   within its matched trial. Allow no new unsupported claims or newly malformed
   outputs, even on answers that were already incorrect. Unlabeled probes stay
   on hold.
4. Limit increases in total tokens and total elapsed time to 10% each, counting
   failures and all calls, including retries. Tokens measure usage, so check
   the provider's prices and billing details separately before claiming a
   dollar saving.
5. Apply the goal selected before measurement.

| Goal | Required improvement | Exploratory 95% interval |
| --- | --- | --- |
| Efficiency | At least 25% fewer total tokens per verified success | Savings in percent |
| Reliability | At least 20% more verified successes relative to baseline | Difference in verified rates in percentage points |

Both goals require a positive lower bound. The bootstrap resamples groups with
all their trials together, because repeats of one task reveal variability but
can't substitute for independent cases. The calculation needs at least two
groups, and a small study can still be unrepresentative. Equal observed counts
don't establish equivalent reliability.

## How the estimates are calculated

Current comparisons carry `policy: 2`. A scored pair requires two complete,
graded attempts with labels, and wins, ties and losses sum to the scored count.
An interrupted run or an unlabeled probe can have recorded usage and zero
scored pairs. Incomplete coverage prevents an improvement estimate.

Group IDs are case-insensitive. Each bootstrap sample takes as many groups as
the original study, with replacement, and all tasks in a selected group travel
together. Agent Lab sorts groups by size and measured totals, so changing the
manifest order or renaming a group leaves the interval unchanged.

* With 2–9 groups, the calculation counts every possible sample, grouping
  repeats by their multiplicity, and uses the first values where accumulated
  weight reaches 2.5% and 97.5%.
* With more groups, it uses 8,192 deterministic draws. For efficiency, the
  simulated lower tail is itself uncertain, so the lower endpoint is stricter:
  with `m` valid draws and ranks starting at 1, the lower rank is
  `max(1, floor(m/40 − sqrt(2 × (m/40) × ln(1000))))`. This guards against
  mistaking simulation noise for a positive lower bound. The same lower rank,
  taken over all draws, limits undefined savings ratios: if that many ratios
  are undefined, or if resampling would risk unsafe integer sums, the savings
  interval is unavailable.
* For reliability with no declining groups, the chance of zero gain is exactly
  `(unchanged groups / total groups) ^ total groups`. When that probability
  reaches 2.5%, the lower endpoint is zero regardless of simulation. If draws
  overestimate this probability, the smallest possible positive rate change
  supplies a conservative floor.

For example, three improving groups and six unchanged groups give a 2.60%
chance of zero gain, so even with 15 → 18 verified answers the lower bound
stays zero and release stays on hold.

Untagged bundles use the original policy for validation, and their recorded
verdict and historical action remain evidence of what happened. Current
decisions and release checks reassess those same sealed attempts with policy 2,
so a previous pass can become a hold without changing the saved experiment.

## Keep evaluation independent

Decide the goal, budget and stopping rule in advance. Work on development cases
until you're ready to freeze one version, and retain every rejected proposal.
Once a final result has influenced the next change, move those cases to the
regression suite and collect fresh groups for the next final. Don't rerun
failed trials to select a better sample. A digest can check that files match a
record, but not who wrote the record or whether someone saw the answers in
advance.

A pair measures progress against the current parent. For cumulative progress,
keep the original version and rerun it alongside the parent and candidate on
the same fresh workload, because three changes that each add 10% latency could
compound to 33.1% on an identical workload. Never combine percentages measured
on different tasks into a cumulative claim.

## Why these checks

* [LangSmith's regression guidance](https://docs.langchain.com/langsmith/evaluation-types)
  emphasizes preserving examples that previously worked, which motivates the
  per-trial loss check.
* [Braintrust's comparison workflow](https://docs.braintrust.dev/evaluate/compare-experiments)
  aligns cases against a persistent baseline, and its
  [routing study](https://www.braintrust.dev/articles/evaluation-driven-model-routing-pareto-frontier)
  applies quality, latency and cost limits before ranking choices.
* [Anthropic's evaluation guidance](https://www.anthropic.com/research/demystifying-evals-for-ai-agents)
  separates a trial's observed outcome from an agent's narration and recommends
  repeated trials. For an edit task, check the file itself.
* [Statsig's holdouts](https://docs.statsig.com/experiments/holdouts-introduction)
  measure cumulative effects separately from individual changes, which for
  offline agent runs motivates the separate original-version comparison.

The numeric thresholds are Agent Lab defaults for this workflow. Calibrate them
against the cost of mistakes in your own deployment before relying on a
recommendation.
