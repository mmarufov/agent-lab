import { isDeepStrictEqual } from "node:util";
import type { Comparison, Manifest, Totals } from "../../contracts/src/experiment";
import { compareRuns } from "./compare";
import { hash } from "./trace";

export type Decision = {
  action: "promote" | "reject" | "hold";
  reasons: string[];
  next: string;
  metrics: {
    base: Totals;
    candidate: Totals;
    expected: number;
    wins: number;
    ties: number;
    losses: number;
    tokenChange: number | null;
    timeChange: number | null;
    savings: number | null;
    verifiedGain: number | null;
    interval: [number, number] | null;
  };
  evidence: {
    comparison: string;
    base: string;
    candidate: string;
    split: string;
    measurement: Manifest["measurement"];
    objective: "efficiency" | "reliability";
    groups: number;
    trials: number;
    locked: boolean;
    complete: boolean;
    measured: boolean;
    labeled: boolean;
    focus: { caseId: string; trial: number; variant?: "base" | "candidate" } | null;
  };
};

function change(before: number | null, after: number | null) {
  return before && after !== null ? (100 * (after - before)) / before : null;
}

// A stopped study can still contain decisive evidence of a regression.
// Missing responses must not be interpreted as an observed loss.
export function harms(c: Comparison) {
  const matched = c.pairs.filter(
    (p) => p.base?.status === "complete" && p.candidate?.status === "complete",
  );
  const loss = matched.find((p) => p.base?.verified && !p.candidate?.verified);
  const incorrect = matched.find((p) => p.base?.grade?.correct && !p.candidate?.grade?.correct);
  const formatLoss = matched.find((p) => p.base?.grade?.format && !p.candidate?.grade?.format);
  const unsupported = matched.find(
    (p) => p.candidate?.grade?.unsupported && !p.base?.grade?.unsupported,
  );
  return { loss, incorrect, unsupported, formatLoss };
}

// The runner's verdict is necessary for promotion. Advancing the local
// baseline also requires adequate replication, intact outcomes and a budget.
// The caller owns the project history and must check for reused final cases.
export function decide(comparison: Comparison): Decision {
  const c = compareRuns(comparison.base, comparison.candidate);
  if (!isDeepStrictEqual(comparison, c)) throw Error("Comparison does not match its run evidence.");

  const m = c.base.manifest;
  const candidate = c.candidate.manifest;
  const groups = new Set(m.cases.map((row) => row.group.toLowerCase())).size;
  const locked = m.split === "final" && m.series?.lock === candidate.sourceHash;
  const trusted = m.measurement === "provider" && m.adapter !== hash("process-v1");
  const { base: a, candidate: b } = c.totals;
  // The first empty slot in case order can precede the actual interruption.
  // Focus on the failing attempt before showing unstarted work.
  const failed = c.pairs.find((p) =>
    [p.base, p.candidate].some((a) => a && a.status !== "complete"),
  );
  const variant =
    failed?.base && failed.base.status !== "complete" ? ("base" as const) : ("candidate" as const);
  const incomplete = failed ?? c.pairs.find((p) => !p.base || !p.candidate);
  const { loss, incorrect, unsupported, formatLoss } = harms(c);
  const invalid = c.pairs.find((p) =>
    [p.base, p.candidate].some((row) => !row?.elapsedMs || !row.usage?.totalTokens),
  );
  const unscored = c.pairs.find((p) =>
    [p.base, p.candidate].some((row) =>
      row?.grade?.checks.some((check) => check.name === "labeled" && !check.pass),
    ),
  );
  const focus = unscored ?? incomplete ?? loss ?? incorrect ?? unsupported ?? formatLoss ?? invalid;
  const measured = !incomplete && !invalid;
  const timeChange =
    !incomplete && a.elapsedMs && b.elapsedMs ? change(a.elapsedMs, b.elapsedMs) : null;
  const tokenChange = !incomplete && b.tokens ? change(a.tokens, b.tokens) : null;
  const metrics = {
    ...c.totals,
    expected: c.expected,
    wins: c.wins,
    ties: c.ties,
    losses: c.losses,
    tokenChange,
    timeChange,
    savings: c.savings,
    verifiedGain: incomplete ? null : change(a.verified, b.verified),
    interval: c.reliability ? c.reliability.interval : c.interval,
  };
  const evidence = {
    comparison: c.id,
    base: m.id,
    candidate: candidate.id,
    split: m.split,
    measurement: m.measurement,
    objective: m.objective ?? ("efficiency" as const),
    groups,
    trials: m.trials,
    locked,
    measured,
    complete: !incomplete,
    labeled: !unscored,
    focus: focus
      ? { caseId: focus.caseId, trial: focus.trial, ...(failed === focus && { variant }) }
      : null,
  };
  const result = (action: Decision["action"], next: string, ...details: string[]): Decision => ({
    action,
    next,
    metrics,
    evidence,
    reasons: [
      ...new Set([...details, ...(c.verdict === "ship" && action !== "promote" ? [] : c.reasons)]),
    ],
  });

  if (unscored)
    return {
      ...result(
        "hold",
        "Add expected answers to the development cases and repeat with a new labeled workload.",
      ),
      reasons: ["Unscored probes cannot establish correctness."],
    };

  if (incomplete)
    return result(
      "hold",
      failed
        ? "Inspect the recorded failure. Keep the original trial. This comparison cannot authorize promotion."
        : "Inspect the missing trial. Resume only unstarted work.",
      ...(failed
        ? [
            variant +
              " " +
              failed.caseId +
              " #" +
              failed.trial +
              " ended with " +
              failed[variant]!.status +
              ". Incomplete pairs are unscored.",
          ]
        : []),
      "Every matched trial must finish before promotion.",
    );

  if (loss || incorrect || unsupported || formatLoss)
    return result(
      "reject",
      "Compare the failed trial with its baseline and add a regression test.",
      ...(loss ? ["Lost verified answers in matched trials."] : []),
      ...(incorrect && !loss ? ["A previously correct answer became incorrect."] : []),
      ...(formatLoss ? ["A previously valid output format became invalid."] : []),
      ...(unsupported ? ["New unsupported claims in matched trials."] : []),
    );

  if (c.verdict === "reject" && m.split === "dev" && m.measurement !== "fixture" &&
      c.wins > 0 && c.losses === 0 && (timeChange ?? 0) <= 10 && (tokenChange ?? 0) <= 10)
    return result("reject", "The baseline stays in place. Use agent-lab verify-fix on the development bundle to check a specific repair.");
  if (c.verdict === "reject" || c.verdict === "trade-off")
    return result("reject", "Keep the baseline. Test a different change on development cases.");
  if (!trusted)
    return result(
      "hold",
      "Connect a trusted provider recorder before measuring a live improvement.",
      "Automatic promotion needs independently recorded provider usage.",
    );
  if (!measured)
    return result(
      "hold",
      "Check recorder coverage and timing on development cases.",
      "Each attempt needs positive token usage and elapsed time.",
    );

  if ((timeChange ?? 0) > 10 || (tokenChange ?? 0) > 10)
    return result(
      "reject",
      "Inspect expensive trials and include all retries in the next proposal.",
      ...(timeChange !== null && timeChange > 10
        ? ["Total time exceeded the 10% increase limit."]
        : []),
      ...(tokenChange !== null && tokenChange > 10
        ? ["Total tokens exceeded the 10% increase limit."]
        : []),
    );

  if (!locked || groups < 2 || m.trials < 2 || c.verdict !== "ship")
    return result(
      "hold",
      "Select one candidate on development cases, lock it and test on fresh held-out groups.",
      ...(!locked ? ["Promotion requires a locked final pair."] : []),
      ...(groups < 2 || m.trials < 2
        ? ["Use at least two independent groups and two trials per case."]
        : []),
    );

  return result(
    "promote",
    "Eligible as a local baseline. Ask the developer before accepting the change or testing another one.",
  );
}
