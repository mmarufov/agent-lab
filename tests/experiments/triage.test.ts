import { expect, test } from "vitest";
import { attemptSchema } from "../../packages/contracts/src/experiment";
import { triage } from "../../packages/cli/src/triage";
import { verifyBundle } from "../../packages/runner/src/bundle";
import { compareRuns } from "../../packages/runner/src/compare";
import { gate } from "../../packages/runner/src/gate";
import { pair } from "./reliability.fixture";
import { reportComparison } from "./report.fixture";

// All host observations and usage below are synthetic. Seal each modified
// attempt with the existing simulated-recorder helper before comparing.
function effects() {
  const runs = pair(["VV", "VV"], ["VV", "VV"], { measurement: "instrumented" });
  for (const run of runs) {
    const candidate = run.manifest.variant === "candidate";
    for (const [i, a] of run.attempts.entries()) {
      const changed = candidate && i === 1;
      a.calls = 0;
      a.usage = null;
      a.events = ["tool scan", "settled"];
      a.outcome = {
        before: "[]",
        after: "[]",
        changes: changed ? ["private insert", "private undo"] : [],
      };
      const check = (pass: boolean) => ({ name: "journal", pass, detail: "private detail" });
      a.grade!.checks = [check(true), check(!changed)];
      run.attempts[i] = attemptSchema.parse(a);
    }
  }
  return reportComparison(runs);
}

test("ranks new failures over carried failures while preserving intermittent repeats", () => {
  const c = reportComparison(pair(["WWV", "VVV", "CVV"], ["WWV", "VVW", "WVV"]));
  const { result, text, exitCode } = triage(c);
  expect(exitCode).toBe(1);
  expect(result).toMatchObject({
    comparison: c.id,
    base: c.base.manifest.id,
    candidate: c.candidate.manifest.id,
    candidateHash: c.candidate.manifest.sourceHash,
    quality: { failed: 4, passed: 5, unknown: 0 },
    failures: { unchanged: 2, added: 2 },
    lost: 1,
    fixed: 0,
    selection: "reject",
    totals: { base: { tokens: 900 }, candidate: { elapsedMs: 900 } },
    focus: { caseId: "case-1", trial: 3, index: 5, regression: true },
  });
  expect(result.cases).toMatchObject([
    { caseId: "case-1", intermittent: true, added: 1 },
    { caseId: "case-2", intermittent: true, added: 1 },
    { caseId: "case-0", carried: 2, passed: 1 },
  ]);
  expect(result.commands).toEqual(
    [result.candidate, result.base].map((id) => `agent-lab inspect ${id} --case case-1`),
  );
  expect(text).toContain("intermittent");
  expect(text).toContain("separate development cases");
  expect(JSON.stringify(result)).not.toContain("confirmed");
});

test("an eligible improvement can still have a failure on both sides", () => {
  const c = reportComparison(pair(["WWV", "WWV", "WWV"], ["WVV", "VVV", "VVV"]));
  const { result, text, exitCode } = triage(c, ["synthetic"], "'sealed evidence'");
  expect(exitCode).toBe(1);
  expect(result.selection).toBe("promote");
  expect(result.focus).toMatchObject({
    caseId: "case-0",
    regression: false,
    carriedChecks: ["synthetic"],
  });
  expect(result.commands).toEqual([`agent-lab report 'sealed evidence' --out ${c.id}.html`]);
  expect(text).toContain(c.id + ".html#trial-0");
  expect(text).not.toContain("agent-lab inspect");
});

test("checks all repeated conditions, including identical replies with different effects", () => {
  const c = effects();
  const diagnostic = triage(c);
  expect(diagnostic.exitCode).toBe(0);
  expect(diagnostic.text).toContain("diagnostic only");
  expect(diagnostic.text).toContain("No model calls");
  expect(diagnostic.result.focus).toMatchObject({
    caseId: "case-0",
    trial: 2,
    sameReplyDifferentEffects: true,
    lostChecks: ["journal"],
    candidate: { writes: 2, stateChanged: false },
    base: { writes: 0, stateChanged: false },
  });
  const required = triage(c, ["journal", "journal"]);
  expect(required.exitCode).toBe(1);
  expect(required.result.quality.required).toEqual(["journal"]);
  expect(required.result.lost).toBe(0);
  expect(required.result.cases).toMatchObject([
    {
      added: 1,
      failuresWithWrites: 1,
      writesWithoutStateChange: 1,
      sameReplyDifferentEffects: 1,
    },
  ]);
  expect(JSON.stringify(required)).not.toMatch(/private|confirmed/);
});

test("unobserved, unlabeled and unmatched trials never count as losses or intermittency", () => {
  const arms = pair(["VVV", "VVV"], ["WVV", "VVV"]);
  arms[1].attempts[1].grade!.checks.push({ name: "labeled", pass: false, detail: "private" });
  arms[1].attempts.splice(2, 1);
  const c = reportComparison(arms);
  const report = triage(c);
  expect(report.exitCode).toBe(2);
  expect(report.result.quality).toMatchObject({ unknown: 2, failed: 1, passed: 3 });
  expect(report.result.cases[0].intermittent).toBe(false);
  expect(report.result.cases[0].findings.map((t) => t.candidate.status)).toEqual([
    "complete",
    "unscored",
    "missing",
  ]);
  expect(report.result.lost).toBe(1);
  const unmatched = triage(c, ["absent"]);
  expect(unmatched.exitCode).toBe(2);
  expect(unmatched.result.failures).toEqual(gate(c, { require: ["absent"] }).result.delta.failures);
  expect(unmatched.result.quality.unknown).toBe(6);
  expect(unmatched.result.action).toContain("missing evidence");
  expect(() => triage(c, [" "])).toThrow(/nonempty/);
});

test("clean tests, unknown usage and synthetic demos retain independent assessment", () => {
  const clean = triage(compareRuns(...pair(["VV", "VV"], ["VV", "VV"], { tokens: null })));
  expect(clean.exitCode).toBe(0);
  expect(clean.result.selection).not.toBe("promote");
  expect(clean.result.focus).toBeNull();
  expect(clean.result.cases).toEqual([]);
  expect(clean.text).toContain("→ unknown");
  const fixture = verifyBundle("packages/cli/demo");
  const demo = triage(fixture);
  expect(demo.exitCode).toBe(2);
  expect(demo.text).toContain("synthetic units");
  expect(demo.result.focus?.caseId).toBe("return");
  fixture.losses++;
  expect(() => triage(fixture)).toThrow(/comparison does not match/i);
});

test("keeps host writes visible when verification fails after the action", () => {
  const arms = pair(["V"], ["V"], { measurement: "instrumented" });
  for (const [index, run] of arms.entries()) {
    const a = run.attempts[0];
    a.calls = 0;
    a.usage = null;
    a.events = ["tool scan", "settled"];
    a.outcome = { before: "[]", after: index ? "[1]" : "[]", changes: index ? ["private write"] : [] };
    if (index) Object.assign(a, { grade: null, verified: false, status: "error", error: "private verifier error" });
    run.attempts[0] = attemptSchema.parse(a);
  }
  const verdict = triage(reportComparison(arms));
  expect(verdict.result.focus?.candidate).toEqual({ status: "error", writes: 1, stateChanged: true });
  expect(verdict.result.cases[0]).toMatchObject({ unknown: 1, unknownWithWrites: 1, failuresWithWrites: 0 });
  expect(verdict.text).toContain("Observed writes");
  expect(JSON.stringify(verdict)).not.toContain("private");
});
