import {
  runSchema,
  type Attempt,
  type Comparison,
  type Run,
  type Totals,
} from "../../contracts/src/experiment";
import { attachmentCount, hash, validateRun } from "./trace";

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
type Sample = { a: number; b: number; x: number; y: number };
function savings(sample: Sample[]) {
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
  return a && b && x && y ? 100 * (1 - (b * x) / (a * y)) : null;
}

// Fixed-seed cluster bootstrap. Never treat repeated trials as independent tasks.
function bootstrap(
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
  groups: Sample[][],
  broken: boolean,
  unsupported: boolean,
): boolean {
  const { base: a, candidate: b } = result.totals;
  const { reasons } = result;
  const trials = result.base.manifest.trials;
  const change = (before: number | null, after: number | null) =>
    !broken && before && after !== null
      ? ((after - before) * 100) / before
      : null;
  result.reliability = {
    gain: change(a.verified, b.verified),
    interval: broken
      ? null
      : bootstrap(groups, (draw) => {
          const delta = draw.reduce((sum, s) => sum + s.y - s.x, 0);
          return (delta * 100) / (draw.length * trials);
        }),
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
  const overTokens = tokenChange !== null && tokenChange > 10;
  const overTime = timeChange !== null && timeChange > 10;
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

export function compareRuns(left: Run, right: Run): Comparison {
  return calculate(left, right, false);
}

// Some version-1 efficiency bundles scored timeouts as unsuccessful answers.
// Accept only an exact replay of the historical serialization. Never expose
// its metrics to a new decision, comparison or report.
export function matchesEarlierTimeoutRecord(c: Comparison, data: string) {
  return (
    !c.reliability &&
    c.totals.base.timeouts + c.totals.candidate.timeouts > 0 &&
    data === JSON.stringify(calculate(c.base, c.candidate, true)) + "\n"
  );
}

function calculate(
  left: Run,
  right: Run,
  historicalTimeouts: boolean,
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
    broken = false;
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
        throw Error("Different or missing initial host state for " + id + " / " + trial);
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
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group)!.push(s);
  }
  if (broken)
    reasons.push(
      "Incomplete coverage or collection error. Inspect the missing or failed attempts.",
    );
  const { base: a, candidate: b } = result.totals;
  if (a.tokens === null || b.tokens === null)
    reasons.push("Token usage is unknown.");
  if (!broken && a.tokens !== null && b.tokens !== null) {
    result.savings = savings(samples);
    if (result.savings !== null) {
      result.interval = bootstrap([...groups.values()], savings);
      const sizes = m.cases.map((t) => Buffer.byteLength(t.source));
      const largest = sizes.indexOf(Math.max(...sizes));
      result.withoutLargest = savings(samples.filter((_, i) => i !== largest));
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
    passed = reliabilityGate(result, [...groups.values()], broken, unsupported);
  } else if (!broken && (unsupported || result.regressions.length)) {
    result.verdict =
      result.savings !== null && result.savings > 0 ? "trade-off" : "reject";
  } else if (result.savings !== null) {
    if (result.savings < 25) {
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
