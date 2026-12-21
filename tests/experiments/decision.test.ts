import { verifyRecords } from "../../packages/runner/src/bundle";
import { renderReport } from "../../packages/report/src/index";
import { describe, expect, it } from "vitest";
import type { Run } from "../../packages/contracts/src/experiment";
import { compareRuns } from "../../packages/runner/src/compare";
import { decide } from "../../packages/runner/src/decision";
import { hash, identity, seal } from "../../packages/runner/src/trace";
import { pair } from "./reliability.fixture";

// These are fabricated trials for testing decision boundaries, never a
// measurement. Start with the warehouse fixture and generate provider events.
function reseal(run: Run) {
  run.manifest.identity = identity(run.manifest);
  run.attempts = run.attempts.map(({ evidence, ...row }) => {
    expect(evidence).toBeTruthy();
    return seal(row, run.manifest);
  });
}
function simulated(...args: Parameters<typeof pair>) {
  const arms = pair(...args);
  for (const run of arms) {
    run.manifest.adapter = hash("simulated recorder");
    run.manifest.runtime = "simulation";
    reseal(run);
  }
  return arms;
}
function efficiency(...args: Parameters<typeof pair>) {
  const arms = simulated(...args);
  for (const run of arms) {
    delete run.manifest.objective;
    reseal(run);
  }
  return compareRuns(...arms);
}

describe("advancing the local baseline", () => {
  it("never treats capitalization as an independent replication", () => {
    const comparison = compareRuns(...simulated(undefined, undefined, { groups: ["same", "SAME"] }));
    const decision = decide(comparison);
    expect(decision.evidence.groups).toBe(1);
    expect(decision.action).toBe("hold");
  });
  it("accepts a confirmed reliability gain on the two budget boundaries", () => {
    const comparison = compareRuns(...simulated(undefined, undefined, { tokens: 110, time: 110 }));
    const copy = structuredClone(comparison);
    const decision = decide(comparison);
    expect(comparison).toEqual(copy);
    expect(decision).toMatchObject({
      action: "promote",
      metrics: { verifiedGain: 20, tokenChange: 10, timeChange: 10, expected: 12, wins: 2 },
      evidence: {
        objective: "reliability",
        trials: 6,
        groups: 2,
        locked: true,
        base: comparison.base.manifest.id,
        candidate: comparison.candidate.manifest.id,
      },
    });
    expect(decision.metrics.interval).toEqual(comparison.reliability?.interval);
    expect(JSON.stringify(decision)).not.toContain("source");
  });

  it("advances a confirmed 25% efficiency improvement", () => {
    const c = efficiency(["VV", "VV"], ["VV", "VV"], { tokens: 75, time: 110 });
    expect(decide(JSON.parse(JSON.stringify(c)))).toMatchObject({
      action: "promote",
      metrics: { savings: 25, timeChange: 10, interval: [25, 25] },
      evidence: { objective: "efficiency", focus: null },
    });
  });

  it("refuses an improved average that conceals a lost repeat", () => {
    const c = efficiency(["VW", "VV"], ["WV", "VV"], { tokens: 50 });
    expect(c.verdict).toBe("ship");
    expect(decide(c)).toMatchObject({
      action: "reject",
      metrics: { wins: 1, losses: 1 },
      evidence: { focus: { caseId: "case-0", trial: 1 } },
    });
  });

  it("points to the most useful development trial when every token count is unknown", () => {
    const focus = (before: string[], after: string[]) =>
      decide(compareRuns(...simulated(before, after, {
        measurement: "instrumented", split: "dev", tokens: null,
      }))).evidence.focus;
    expect(focus(["V", "W"], ["V", "V"])).toEqual({ caseId: "case-1", trial: 1 });
    expect(focus(["V", "W", "W"], ["V", "V", "W"])).toEqual({ caseId: "case-2", trial: 1 });
    expect(focus(["W", "W", "V"], ["V", "W", "W"])).toEqual({ caseId: "case-2", trial: 1 });
  });

  it("spares neither an unsupported answer nor a correct but unverified regression", () => {
    for (const after of ["VU", "VW"]) {
      const c = efficiency(["VV", "VC"], ["VV", after], { tokens: 50 });
      expect(c.losses).toBe(0);
      expect(decide(c)).toMatchObject({
        action: "reject",
        evidence: { focus: { caseId: "case-1", trial: 2 } },
      });
    }
  });

  it("blocks new malformed routing labels even on an already incorrect pair", () => {
    const arms = simulated(["VW", "VV"], ["VW", "VV"], { tokens: 50 });
    for (const arm of arms) {
      delete arm.manifest.objective;
      arm.attempts[1].grade!.format = arm === arms[0];
      reseal(arm);
    }
    const decision = decide(compareRuns(...arms));
    expect(decision.action).toBe("reject");
    expect(decision.reasons.join(" ")).toMatch(/format/);
  });

  it("holds probes with missing independent labels", () => {
    const arms = simulated();
    for (const arm of arms) {
      arm.attempts[0].grade!.checks.push({ name: "labeled", pass: false, detail: "probe" });
      reseal(arm);
    }
    expect(decide(compareRuns(...arms))).toMatchObject({
      action: "hold",
      evidence: { labeled: false },
    });
  });

  it("rejects excess time or total usage despite a lower cost per verified task", () => {
    const slow = efficiency(["VV", "VV"], ["VV", "VV"], { tokens: 50, time: 111 });
    const costly = efficiency(["VW", "VW"], ["VV", "VV"], { tokens: 111 });
    for (const c of [slow, costly]) {
      expect(c.verdict).toBe("ship");
      expect(decide(c).action).toBe("reject");
      expect(decide(c).reasons.join(" ")).toMatch(/10%/);
    }
  });

  it("rejects missing improvement and directs development wins to fresh cases", () => {
    expect(decide(efficiency(["VV", "VV"], ["VV", "VV"], { tokens: 76 })).action).toBe("reject");
    const result = decide(compareRuns(...simulated(undefined, undefined, { split: "dev" })));
    expect(result).toMatchObject({ action: "hold", evidence: { locked: false } });
    expect(result.next).toMatch(/fresh held-out/);
  });

  it("holds synthetic, self-reported, process-only and unsealed evidence", () => {
    const cases: Parameters<typeof pair>[2][] = [
      { measurement: "fixture" },
      { measurement: "instrumented" },
      { unpaired: true },
      { groups: ["same", "same"] },
      { tokens: null },
      { time: 0 },
    ];
    for (const options of cases) {
      const c = compareRuns(...simulated(undefined, undefined, options));
      expect(decide(c).action).toBe("hold");
    }
    const c = compareRuns(...pair());
    expect(c.verdict).toBe("ship");
    expect(decide(c).action).toBe("hold");
  });

  it("holds a single trial even with multiple independent groups", () => {
    const c = efficiency(["V", "V"], ["V", "V"], { tokens: 50 });
    expect(c.verdict).toBe("ship");
    expect(decide(c).action).toBe("hold");
  });

  it("distinguishes incomplete work from an observed regression", () => {
    const runs = simulated();
    runs[1].attempts.shift();
    const decision = decide(compareRuns(...runs));
    expect(decision).toMatchObject({
      action: "hold",
      metrics: { tokenChange: null, timeChange: null, verifiedGain: null },
      evidence: { focus: { caseId: "case-0", trial: 1 } },
    });
  });

  it("holds a timeout even if its tokens are known and the other arm also failed", () => {
    const runs = simulated(["VW", "VV"], ["VW", "VV"], { tokens: 50 });
    for (const run of runs) {
      delete run.manifest.objective;
      Object.assign(run.attempts[1], { status: "timeout", error: "timeout", grade: null });
      reseal(run);
    }
    const c = compareRuns(...runs);
    expect(c.verdict).toBe("inconclusive");
    expect(c.ties).toBe(3);
    expect(decide(c)).toMatchObject({
      action: "hold",
      evidence: { focus: { caseId: "case-0", trial: 2, variant: "base" } },
    });
  });

  it("validates the decision against the underlying pair and its locked source", () => {
    const c = compareRuns(...simulated());
    const fake = structuredClone(c);
    fake.totals.base.tokens = 42;
    expect(() => decide(fake)).toThrow(/evidence/);
    const manual = compareRuns(...simulated(undefined, undefined, { split: "dev" }));
    manual.verdict = "ship";
    expect(() => decide(manual)).toThrow(/evidence/);
    c.candidate.manifest.series!.lock = hash("unrelated");
    expect(() => decide(c)).toThrow(/locked/);
  });
});

it("excludes timed-out pairs, prioritizes the failed arm and strictly replays historical totals", () => {
  const runs = simulated(["VV", "WV"], ["VV", "VV"], { tokens: 50 });
  for (const run of runs) {
    delete run.manifest.objective;
    run.attempts.splice(3, 1);
    run.attempts.splice(1, 1);
  }
  Object.assign(runs[0].attempts[1], {
    status: "timeout",
    error: "timeout",
    grade: null,
    usage: null,
  });
  for (const run of runs) reseal(run);
  const c = compareRuns(...runs);
  expect(c).toMatchObject({ wins: 0, losses: 0, ties: 1, verdict: "inconclusive", savings: null });
  expect(decide(c)).toMatchObject({
    action: "hold",
    evidence: { focus: { caseId: "case-1", trial: 1, variant: "base" } },
  });
  const page = renderReport(c);
  expect(page).toContain("0 wins · 1 ties · 0 losses");
  expect(page).toContain("Inspect case-1 · Trial 1");
  expect(page).toContain("Timed out · Unscored");
  const historical = compareRuns(...runs, 1);
  function replay(wins: number, comparison = historical) {
    const data = JSON.stringify({ ...comparison, wins }) + "\n";
    return verifyRecords(data, hash(data) + "  comparison.json\n");
  }
  expect(replay(1)).toEqual(historical);
  expect(() => replay(2)).toThrow(/does not match/);
  expect(() => replay(1, c)).toThrow(/does not match/);
});
