import {
  runSchema,
  type Attempt,
  type Comparison,
  type Run,
  type Totals,
} from "../../contracts/src/experiment";
import { attachmentCount, hash, validateRun } from "./trace";
import { unscored } from "./diagnose";
import { exceedsOverhead, intervals, reduction, type Sample } from "./estimator";

export class IncomparablePairError extends Error {}

// Trials with missing labels can exercise the plumbing, but provide no
// evidence of a win, loss or tie. Both grades must refer to completed work.
export function scoredAttempt(a: Attempt | null) {
  return Boolean(a?.status === "complete" && a.grade && !unscored(a));
}

export function scoredPair(base: Attempt | null, candidate: Attempt | null) {
  return scoredAttempt(base) && scoredAttempt(candidate);
}

export function scoredCounts(c: Comparison) {
  const counts = { scored: 0, base: 0, candidate: 0, wins: 0, ties: 0, losses: 0 };
  for (const { base, candidate } of c.pairs) {
    if (!base || !candidate || !scoredPair(base, candidate)) continue;
    counts.scored++;
    if (base.verified) counts.base++;
    if (candidate.verified) counts.candidate++;
    if (base.verified === candidate.verified) counts.ties++;
    else if (base.verified) counts.losses++;
    else counts.wins++;
  }
  return counts;
}

function totals(attempts: Attempt[]): Totals {
  const n = (predicate: (a: Attempt) => unknown) =>
    attempts.filter(predicate).length;
  const sum = (value: (a: Attempt) => number) =>
    attempts.reduce((s, a) => s + value(a), 0);
  const verified = n((a) => a.verified);
  const tokens =
    attempts.length && attempts.every((a) => a.usage !== null)
      ? sum((a) => a.usage!.totalTokens)
      : null;
  return {
    attempts: attempts.length,
    verified,
    tokens,
    perVerified: verified && tokens !== null ? tokens / verified : null,
    calls: sum((a) => a.calls),
    tools: sum((a) => a.tools.length - attachmentCount(a)),
    elapsedMs: sum((a) => a.elapsedMs),
    correct: n((a) => a.grade?.correct),
    citations: n((a) => a.grade?.citations),
    format: n((a) => a.grade?.format),
    abstained: n((a) => a.grade?.abstained),
    unsupported: n((a) => a.grade?.unsupported),
    timeouts: n((a) => a.status === "timeout"),
  };
}
function savings(sample: Sample[], policy: 1 | 2 = 1) {
  let a = 0,
    b = 0,
    x = 0,
    y = 0;
  for (const item of sample) {
    a += item.a;
    b += item.b;
    x += item.x;
    y += item.y;
  }
  if (policy === 2) return reduction({ a, b, x, y });
  return a && b && x && y ? 100 * (1 - (b * x) / (a * y)) : null;
}

// Frozen policy 1 estimator. Only for replay of historical evidence and receipts.
function historicalBootstrap(
  groups: Sample[][],
  statistic: (draw: Sample[]) => number | null,
): [number, number] | null {
  if (groups.length < 2) return null;
  let state = 4403;
  const draws: number[] = [];
  for (let n = 0; n < 2000; n++) {
    const draw = groups.flatMap(() => {
      state = (Math.imul(1664525, state) + 1013904223) >>> 0;
      return groups[Math.floor((groups.length * state) / 2 ** 32)];
    });
    const s = statistic(draw);
    if (s !== null) draws.push(s);
  }
  if (draws.length < 1950) return null;
  draws.sort((a, b) => a - b);
  return [
    draws[Math.floor(draws.length * 0.025)],
    draws[Math.floor(draws.length * 0.975)],
  ];
}

// A gain is relative to baseline successes. The confidence interval uses
// absolute percentage points so draws with zero baseline successes still count.
function reliabilityGate(
  result: Comparison,
  rateInterval: [number, number] | null,
  broken: boolean,
  unsupported: boolean,
): boolean {
  const { base: a, candidate: b } = result.totals;
  const { reasons } = result;
  const change = (before: number | null, after: number | null) =>
    !broken && before && after !== null
      ? ((after - before) * 100) / before
      : null;
  result.reliability = {
    gain: change(a.verified, b.verified),
    interval: rateInterval,
    tokenChange: b.tokens ? change(a.tokens, b.tokens) : null,
    timeChange: b.elapsedMs ? change(a.elapsedMs, b.elapsedMs) : null,
  };
  if (broken) return false;
  const { gain, interval, tokenChange, timeChange } = result.reliability;
  if (result.losses) reasons.push("Lost verified answers in matched trials.");
  if (b.correct < a.correct) reasons.push("Fewer correct answers overall.");
  const unresolved = b.unsupported > 0 && b.unsupported >= a.unsupported;
  if (unresolved)
    reasons.push("Unsupported answers must decrease or stay at zero.");
  const harm =
    unsupported ||
    result.regressions.length ||
    result.losses ||
    b.correct < a.correct ||
    unresolved;
  if (gain === null)
    reasons.push("Relative gain requires a verified baseline answer.");
  else if (gain < 20) reasons.push("Observed verified gain below 20%.");
  if (a.tokens === 0 || b.tokens === 0)
    reasons.push("Both token totals must be positive.");
  if (timeChange === null) reasons.push("Both elapsed times must be positive.");
  const overTokens = exceedsOverhead(a.tokens, b.tokens, result.policy ?? 1);
  const overTime = exceedsOverhead(a.elapsedMs, b.elapsedMs, result.policy ?? 1);
  if (overTokens) reasons.push("Total tokens exceeded the 10% increase limit.");
  if (overTime) reasons.push("Total time exceeded the 10% increase limit.");
  if (!interval || interval[0] <= 0)
    reasons.push("Too little independent evidence for a positive lower bound.");

  if (harm) result.verdict = b.verified > a.verified ? "trade-off" : "reject";
  else if (gain !== null && gain < 20) result.verdict = "reject";
  else if (gain !== null && (overTokens || overTime))
    result.verdict = "trade-off";
  else
    return (
      gain !== null &&
      tokenChange !== null &&
      timeChange !== null &&
      interval !== null &&
      interval[0] > 0
    );
  return false;
}

export function compareRuns(left: Run, right: Run, policy: 1 | 2 = 2): Comparison {
  return calculate(left, right, false, policy);
}

// Version 1 evidence remains readable and downloadable, but a new assessment
// always recomputes from the sealed runs instead of adopting its old verdict.
export function currentAssessment(c: Comparison) {
  return c.policy === 2 ? c : compareRuns(c.base, c.candidate);
}

// Some version-1 efficiency bundles scored timeouts as unsuccessful answers.
// Accept only an exact replay of the historical serialization. Never expose
// its metrics to a new decision, comparison or report.
export function matchesEarlierTimeoutRecord(c: Comparison, data: string) {
  return (
    !c.policy && !c.reliability &&
    c.totals.base.timeouts + c.totals.candidate.timeouts > 0 &&
    data === JSON.stringify(calculate(c.base, c.candidate, true, 1)) + "\n"
  );
}

function calculate(
  left: Run,
  right: Run,
  historicalTimeouts: boolean,
  policy: 1 | 2,
): Comparison {
  const base = runSchema.parse(left),
    candidate = runSchema.parse(right);
  validateRun(base);
  validateRun(candidate);
  const m = base.manifest,
    c = candidate.manifest;
  const ids = new Set(base.attempts.map((a) => a.id));
  if (
    m.id === c.id ||
    m.variant !== "base" ||
    c.variant !== "candidate" ||
    m.identity !== c.identity ||
    JSON.stringify(m.series) !== JSON.stringify(c.series) ||
    candidate.attempts.some((a) => ids.has(a.id))
  )
    throw Error("Expected distinct matched baseline and candidate runs.");
  const expected = m.cases.length * m.trials;
  const result: Comparison = {
    version: 1,
    ...(policy === 2 && { policy }),
    id: "cmp-" + hash([base, candidate]).slice(0, 24),
    verdict: "inconclusive",
    reasons: [],
    base,
    candidate,
    totals: {
      base: totals(base.attempts),
      candidate: totals(candidate.attempts),
    },
    expected,
    savings: null,
    interval: null,
    withoutLargest: null,
    wins: 0,
    ties: 0,
    losses: 0,
    regressions: [],
    improvements: [],
    pairs: [],
  };
  const groups = new Map<string, Sample[]>(),
    samples: Sample[] = [];
  const reasons = result.reasons;
  let unsupported = false,
    broken = false,
    unlabeled = false;
  const lookup = (r: Run) =>
    new Map(r.attempts.map((a) => [a.caseId + "/" + a.trial, a]));
  const before = lookup(base),
    after = lookup(candidate);
  for (const { id, group } of m.cases) {
    const s = { a: 0, b: 0, x: 0, y: 0 };
    let complete = true;
    for (let trial = 1; trial <= m.trials; trial++) {
      const a = before.get(id + "/" + trial) ?? null,
        b = after.get(id + "/" + trial) ?? null;
      result.pairs.push({ caseId: id, trial, base: a, candidate: b });
      if (
        !a ||
        !b ||
        [a, b].some(
          (t) =>
            t.status === "error" ||
            t.status === "interrupted" ||
            (t.status === "timeout" && !historicalTimeouts),
        )
      ) {
        broken = true;
        complete = false;
        continue;
      }
      // An external service must start in the same state on both sides.
      // An empty change log is an observation, not a missing snapshot.
      if (a.outcome?.before !== b.outcome?.before)
        throw new IncomparablePairError("Different or missing initial host state for " + id + " / " + trial);
      if (policy === 2 && !scoredPair(a, b)) {
        complete = false;
        unlabeled = true;
        continue;
      }
      if (a.verified === b.verified) result.ties++;
      else if (a.verified) result.losses++;
      else result.wins++;
      if (b.grade?.unsupported && !a.grade?.unsupported) unsupported = true;
      s.a += a.usage?.totalTokens ?? 0;
      s.b += b.usage?.totalTokens ?? 0;
      s.x += Number(a.verified);
      s.y += Number(b.verified);
    }
    if (complete && s.y < s.x) result.regressions.push(id);
    if (complete && s.y > s.x) result.improvements.push(id);
    samples.push(s);
    const key = policy === 2 ? group.toLowerCase() : group;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(s);
  }
  if (broken)
    reasons.push(
      "Incomplete coverage or collection error. Inspect the missing or failed attempts.",
    );
  if (unlabeled) {
    broken = true;
    reasons.push("Unscored probes need independent labels. No improvement can be inferred.");
  }
  const { base: a, candidate: b } = result.totals;
  if (policy === 2 && [a, b].some(t =>
    ![t.tokens ?? 0, t.calls, t.elapsedMs].every(Number.isSafeInteger)))
    throw new IncomparablePairError("Measurement totals exceed safe integer precision");
  const clusters = [...groups.values()];
  const current = !broken && policy === 2
    ? intervals(clusters, m.trials, !!(a.tokens && b.tokens && a.verified && b.verified), !!m.objective)
    : null;
  if (a.tokens === null || b.tokens === null)
    reasons.push("Token usage is unknown.");
  if (!broken && a.tokens !== null && b.tokens !== null) {
    result.savings = savings(samples, policy);
    if (result.savings !== null) {
      result.interval = current ? current.efficiency : historicalBootstrap(clusters, savings);
      const sizes = m.cases.map((t) => Buffer.byteLength(t.source));
      const largest = sizes.reduce((best, size, i) =>
        size > sizes[best] || (policy === 2 && size === sizes[best] &&
          m.cases[i].id < m.cases[best].id) ? i : best, 0);
      result.withoutLargest = savings(samples.filter((_, i) => i !== largest), policy);
    } else if (!m.objective)
      reasons.push(
        "Positive token totals and verified results in both arms are required to estimate savings.",
      );
  }
  if (result.regressions.length)
    reasons.push(
      "Fewer verified results on " + result.regressions.join(", ") + ".",
    );
  if (unsupported) reasons.push("New unsupported claims in matched trials.");
  let passed = false;
  if (m.objective === "reliability") {
    const interval = broken ? null : current ? current.reliability : historicalBootstrap(clusters, draw => {
      const delta = draw.reduce((total, s) => total + s.y - s.x, 0);
      return (delta * 100) / (draw.length * m.trials);
    });
    passed = reliabilityGate(result, interval, broken, unsupported);
  } else if (!broken && (unsupported || result.regressions.length)) {
    result.verdict =
      result.savings !== null && result.savings > 0 ? "trade-off" : "reject";
  } else if (result.savings !== null) {
    // The displayed ratio can round to the cutoff. Compare the exact
    // integer products when deciding whether at least 25% was saved.
    const belowTarget = policy === 2
      ? BigInt(4) * BigInt(b.tokens!) * BigInt(a.verified) > BigInt(3) * BigInt(a.tokens!) * BigInt(b.verified)
      : result.savings < 25;
    if (belowTarget) {
      result.verdict = "reject";
      reasons.push("Observed savings below 25%.");
    } else if (!result.interval || result.interval[0] <= 0)
      reasons.push(
        "Too little independent evidence for a positive lower bound.",
      );
    else passed = true;
  }
  if (passed) {
    if (m.measurement === "instrumented")
      reasons.push(
        "Usage is self-reported. Confirm it with a trusted recorder before adoption.",
      );
    else if (m.split === "final" && !m.series)
      reasons.push("Final evidence lacks a sealed pair and locked candidate.");
    else if (m.measurement === "fixture") {
      result.verdict = "illustrative";
      reasons.push(
        result.reliability
          ? "Fixture passed. Synthetic results cannot establish a real reliability gain."
          : "Fixture passed. Synthetic counts cannot establish a real model saving.",
      );
    } else if (m.split !== "final") {
      reasons.push(
        "Development evidence only. Lock the candidate and evaluate on held-out tasks.",
      );
    } else {
      result.verdict = "ship";
      reasons.push(
        result.reliability
          ? "At least 20% more verified answers within the 10% token and time limits, with no lost verified answers or new unsupported claims. Review before adoption."
          : "At least 25% observed savings, no task regression or new unsupported claims. Review before adoption.",
      );
    }
  }
  return result;
}
