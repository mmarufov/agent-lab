import { expect, test } from "vitest";
import { verifyRecords } from "../../packages/runner/src/bundle";
import { compareRuns, currentAssessment, scoredCounts } from "../../packages/runner/src/compare";
import { decide, replayDecision } from "../../packages/runner/src/decision";
import { intervals, reduction } from "../../packages/runner/src/estimator";
import { verifyFix } from "../../packages/runner/src/fix";
import { gate } from "../../packages/runner/src/gate";
import { hash } from "../../packages/runner/src/trace";
import { placements, synthetic } from "./policy.fixture";
import { pair } from "./reliability.fixture";

function replay(value: unknown) {
  const data = JSON.stringify(value) + "\n";
  return verifyRecords(data, hash(data) + "  comparison.json\n");
}

test("all 84 placements give the same exact zero reliability bound and block release", () => {
  let count = 0;
  const outcomes = new Set<string>();
  for (const runs of placements()) {
    const c = compareRuns(...runs);
    outcomes.add(JSON.stringify([c.reliability, c.interval, c.withoutLargest]));
    expect(c).toMatchObject({ policy: 2, verdict: "inconclusive", reliability: { gain: 20 } });
    expect(c.reliability?.interval?.[0]).toBe(0);
    expect(gate(c, { release: true })).toMatchObject({
      exitCode: 2,
      result: { status: "unknown", selection: "hold", quality: { passed: 18 } },
    });
    count++;
  }
  expect(count).toBe(84);
  expect(outcomes.size).toBe(1);
}, 30000);

test("strict historical replay preserves a previous promotion without granting a new one", () => {
  const [, runs] = placements();
  const historical = compareRuns(...runs, 1);
  expect(historical).not.toHaveProperty("policy");
  expect(historical.verdict).toBe("ship");
  const restored = replay(historical);
  expect(restored).toEqual(historical);
  expect(replayDecision(restored, 1).action).toBe("promote");
  expect(decide(restored)).toMatchObject({ action: "hold", evidence: { policy: 2 } });
  expect(currentAssessment(restored)).toEqual(compareRuns(...runs));
  expect(gate(restored, { release: true })).toMatchObject({
    exitCode: 2,
    result: { policy: 2, recordedVerdict: "ship", selection: "hold" },
  });
  for (const policy of [0, 1, 3, null, "2"])
    expect(() => replay({ ...historical, policy })).toThrow(/Unsupported comparison policy/);
  expect(() => replay({ ...historical, policy: 2 })).toThrow(/does not match/);
  expect(() => replay({ ...historical, verdict: "inconclusive" })).toThrow(/does not match/);
});

function savings(costs: number[], reverse = false) {
  const rows = costs.map(() => "VV");
  const runs = pair(rows, rows);
  for (const run of runs) delete run.manifest.objective;
  for (const [i, a] of runs[1].attempts.entries())
    a.usage!.input = a.usage!.totalTokens = costs[Math.floor(i / 2)];
  const order = costs.map((_, i) => i);
  return compareRuns(...synthetic(runs, reverse ? order.reverse() : order));
}

test.each([
  { n: 9, changed: 3, status: "inconclusive" },
  { n: 9, changed: 4, status: "ship" },
  { n: 11, changed: 3, status: "inconclusive" },
  { n: 11, changed: 6, status: "ship" },
])("efficiency is stable across order changes ($changed of $n groups)", ({ n, changed, status }) => {
  const costs = Array.from({ length: n }, (_, i) => i < changed ? 1 : 100);
  const c = savings(costs);
  expect(c.savings).toBeGreaterThanOrEqual(25);
  expect(c.verdict).toBe(status);
  expect(c.interval![0] > 0).toBe(status === "ship");
  expect(savings(costs, true)).toMatchObject({
    verdict: status, interval: c.interval, withoutLargest: c.withoutLargest,
  });
});

test("large no-loss studies use exact zero mass and keep uneven groups together", () => {
  // Three of twelve groups gained, so (9/12)^12 > 1/40. A fourth
  // improving group drops that mass below 1/40.
  const groups = Array.from({ length: 12 }, (_, i) =>
    Array.from({ length: i + 1 }, () => ({ a: 100, b: 90, x: 1, y: i < 3 ? 2 : 1 })));
  const result = intervals(groups, 2, true, true);
  expect(result.reliability?.[0]).toBe(0);
  expect(intervals([...groups].reverse(), 2, true, true)).toEqual(result);
  groups[3][0].y = 2;
  expect(intervals(groups, 2, true, true).reliability?.[0]).toBeGreaterThan(0);
});

test("the efficiency sign survives rounded products and unsafe resampled totals hold", () => {
  const a = 2 ** 52;
  expect(reduction({ a: a + 1, b: a, x: 10000, y: 10000 })).toBeGreaterThan(0);
  expect(reduction({ a, b: a + 1, x: 10000, y: 10000 })).toBeLessThan(0);
  const groups = [1, a].map(tokens => [{ a: tokens, b: 1, x: 1, y: 1 }]);
  expect(intervals(groups, 1, true, true)).toEqual({ efficiency: null, reliability: [0, 0] });
});

test.each(["tokens", "time"])("a rounded increase cannot hide excess %s", metric => {
  // 10 * after - 11 * before = 1 exactly. Floating point reports 10%.
  const totals = [8188362958855409, 9007199254740950];
  const arms = pair(["VC", "VC"], ["VV", "VV"]);
  for (const [i, arm] of arms.entries()) {
    const first = arm.attempts[0];
    if (metric === "tokens") first.usage!.input = first.usage!.totalTokens = totals[i] - 300;
    else first.elapsedMs = totals[i] - 300;
  }
  const runs = synthetic(arms);
  const old = replay(compareRuns(...runs, 1));
  expect(replayDecision(old, 1).action).toBe("promote");
  expect(gate(old, { release: true }).exitCode).toBe(1);
  expect(compareRuns(...runs).verdict).toBe("trade-off");
  for (const arm of arms) arm.manifest.split = "dev";
  expect(verifyFix(compareRuns(...synthetic(arms)), "case-0", [])).toMatchObject({
    status: "fail", development: { budget: "fail" },
  });
});

test("unlabeled smoke tests give no ties, including a historical bundle", () => {
  const arms = pair(["WW"], ["WW"]);
  for (const run of arms) for (const row of run.attempts)
    row.grade!.checks.push({ name: "labeled", pass: false, detail: "probe" });
  const runs = synthetic(arms);
  const old = replay(compareRuns(...runs, 1));
  const current = compareRuns(...runs);
  expect(old.ties).toBe(2);
  expect(current).toMatchObject({ wins: 0, losses: 0, ties: 0, savings: null, verdict: "inconclusive" });
  expect(currentAssessment(old)).toEqual(current);
  for (const c of [old, current]) {
    expect(decide(c)).toMatchObject({
      action: "hold", metrics: { scored: 0, wins: 0, losses: 0, ties: 0, verifiedGain: null },
    });
    const check = gate(c);
    expect(check.text).toContain("No scored pairs");
    expect(check.result).toMatchObject({ quality: { unknown: 2 }, delta: { scored: 0 } });
  }
});

test("mixed and missing pairs cannot contribute a win, tie, loss or gain", () => {
  const arms = pair(["VC", "VV", "VC"], ["VV", "VC", "VV"]);
  arms[1].attempts.pop();
  arms[0].attempts[0].grade!.checks.push({ name: "labeled", pass: false, detail: "probe" });
  arms[1].attempts[2].grade!.checks.push({ name: "labeled", pass: false, detail: "probe" });
  const c = compareRuns(...synthetic(arms));
  expect(c).toMatchObject({ expected: 6, wins: 1, losses: 1, ties: 1, savings: null });
  expect(scoredCounts(c)).toEqual({ scored: 3, base: 2, candidate: 2, wins: 1, losses: 1, ties: 1 });
  expect(decide(c).metrics.verifiedGain).toBeNull();
  expect(gate(c).result).toMatchObject({
    delta: { scored: 3, baseVerified: 2, candidateVerified: 2 },
    quality: { unknown: 3 },
  });
});
