import type { Attempt, Comparison, Run, Usage } from "../../contracts/src/experiment";
import { scoredCounts, scoredPair } from "./compare";

function empty(): Usage {
  return { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0 };
}

function add(sum: Usage, part: Usage) {
  for (const key of Object.keys(sum) as (keyof Usage)[]) sum[key] += part[key];
}

// Legacy provider records can have calls but a zero placeholder for usage.
// Keep explicit zero units on fixtures and offline instrumentation.
function receipt(run: Run, attempt: Attempt | null) {
  if (!attempt?.usage) return null;
  if (run.manifest.measurement === "provider" && attempt.calls > 0 && !attempt.usage.totalTokens)
    return null;
  return attempt.usage;
}

// All recorded attempts count, including retries and wrong answers. A missing
// receipt must never appear as a free call. Old traces may have totals only.
function arm(run: Run) {
  const total = empty(), first = empty(), later = empty();
  let missing = 0, byCall = true, calls = 0;
  for (const attempt of run.attempts) {
    calls += attempt.calls;
    const usage = receipt(run, attempt);
    if (!usage) {
      missing++;
      continue;
    }
    add(total, usage);
    const turns = attempt.callUsage ?? (attempt.retry
      ? [attempt.retry.first.usage, attempt.retry.lastUsage]
      : attempt.calls === 1 ? [usage] : undefined);
    if (!turns) byCall = false;
    else turns.forEach((turn, i) => add(i ? later : first, turn));
  }
  const complete = missing === 0 && run.attempts.length > 0;
  return {
    attempts: run.attempts.length, missing, calls,
    elapsedMs: run.attempts.reduce((sum, attempt) => sum + attempt.elapsedMs, 0),
    total: complete ? total : null,
    first: complete && byCall ? first : null,
    later: complete && byCall ? later : null,
  };
}

export function tokenBreakdown(c: Comparison) {
  const base = arm(c.base), candidate = arm(c.candidate);
  const quality = scoredCounts(c);
  const measured = base.total && candidate.total && quality.scored === c.expected;
  const delta = measured ? candidate.total!.totalTokens - base.total!.totalTokens : null;
  return {
    measurement: c.base.manifest.measurement, expected: c.expected, quality,
    base, candidate, delta,
    changePercent: delta !== null && base.total?.totalTokens
      ? 100 * delta / base.total.totalTokens : null,
  };
}

export function usageTrials(c: Comparison) {
  return c.pairs.map(({ caseId, trial, base, candidate }) => {
    const before = receipt(c.base, base)?.totalTokens ?? null;
    const after = receipt(c.candidate, candidate)?.totalTokens ?? null;
    const scored = scoredPair(base, candidate);
    return {
      caseId, trial, before, after,
      delta: scored && before !== null && after !== null ? after - before : null,
      outcome: !scored ? "unscored" : base!.verified
        ? candidate!.verified ? "kept" : "lost"
        : candidate!.verified ? "fixed" : "failed both",
    };
  }).sort((a, b) =>
    Math.abs(b.delta ?? 0) - Math.abs(a.delta ?? 0) ||
    (a.caseId < b.caseId ? -1 : a.caseId > b.caseId ? 1 : a.trial - b.trial));
}
