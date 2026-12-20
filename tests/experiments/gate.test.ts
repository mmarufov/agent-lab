import { expect, test } from "vitest";
import { gate, correctness, assessTests, junit } from "../../packages/runner/src/gate";
import { compareRuns } from "../../packages/runner/src/compare";
import { diagnose } from "../../packages/runner/src/diagnose";
import { renderReport } from "../../packages/report/src/index";
import { pair } from "./reliability.fixture";

import { hash, identity, seal } from "../../packages/runner/src/trace";

// Decision boundary only. No provider was called by these unit tests.
function simulated(...args: Parameters<typeof pair>) {
  const arms = pair(...args);
  for (const run of arms) {
    run.manifest.adapter = hash("simulated recorder");
    run.manifest.runtime = "simulation";
    run.manifest.identity = identity(run.manifest);
    run.attempts = run.attempts.map(({ evidence, ...row }) => {
      expect(evidence).toBeTruthy();
      return seal(row, run.manifest);
    });
  }
  return arms;
}
const before = ["WWV", "WWV", "WWV"];
const after = ["VVV", "VVV", "VVV"];

test("promoting a relative improvement never excuses inherited errors", () => {
  const comparison = compareRuns(...simulated(before, ["WVV", "VVV", "VVV"]));
  const check = gate(comparison, { release: true, require: ["synthetic"] });
  expect(check).toMatchObject({
    exitCode: 1,
    result: {
      selection: "promote",
      status: "fail",
      quality: { passed: 8, failed: 1, unknown: 0 },
      delta: { failures: { unchanged: 1, added: 0, unknown: 0 } },
    },
  });
  expect(check.text).toContain("case-0 #1");
  const markup = renderReport(comparison, false);
  expect(markup).toContain("Release checks still block");
  expect(markup).toContain('href="#trial-0"');
  expect(junit(check.result)).toContain('tests="10" failures="1" errors="0"');
});

test("a new required failure counts once even when the trial was already unverified", () => {
  const c = compareRuns(...pair(["WWV"], ["WVW"]));
  const condition = (pass: boolean) => ({ name: "authorization", pass, detail: "private" });
  for (const p of c.pairs) p.base!.grade!.checks.push(condition(true));
  c.pairs[0].candidate!.grade!.checks.push(condition(true), condition(false));
  // The second trial has no candidate authorization check. The third also lost verification.
  c.pairs[2].candidate!.grade!.checks.push(condition(false));
  expect(assessTests(c).failures).toEqual({ unchanged: 1, added: 1, unknown: 0 });
  expect(assessTests(c, ["authorization"]).failures).toEqual({ unchanged: 0, added: 2, unknown: 1 });
});

test("correctness and citation losses count even without a lost verified result", () => {
  const c = compareRuns(...pair(["CVV", "WVV"], ["WVV", "WVV"]));
  const { result } = gate(c, { release: true });
  expect(result.selection).toBe("reject");
  expect(result.delta.lost).toHaveLength(0);
  expect(result.delta.failures).toEqual({ unchanged: 1, added: 1, unknown: 0 });
  // The second incorrect answer also loses previously valid citations.
  c.pairs[3].base!.grade!.citations = true;
  expect(assessTests(c).failures).toEqual({ unchanged: 0, added: 2, unknown: 0 });
});

test("an undefined relative gain cannot hide a known provider budget breach", () => {
  const c = compareRuns(...simulated(["WWW", "WWW"], ["VVV", "VVV"], { tokens: 111 }));
  expect(c.verdict).toBe("inconclusive");
  expect(gate(c).exitCode).toBe(0);
  expect(gate(c, { release: true }).exitCode).toBe(1);
  expect(renderReport(c)).toContain('<h1 class="bad">reject</h1>');
});
test("distinguishes functional checks, local promotion eligibility, fixtures and missing contracts", () => {
  const dev = compareRuns(...pair(before, after, { split: "dev" }));
  expect(gate(dev, { require: ["synthetic"] }).exitCode).toBe(0);
  expect(gate(dev, { release: true }).exitCode).toBe(2);
  expect(gate(compareRuns(...simulated(before, after)), { release: true }).exitCode).toBe(0);
  expect(gate(compareRuns(...pair(before, after, { measurement: "fixture" }))).exitCode).toBe(2);
  const missing = gate(dev, { require: ['no<"&>', 'no<"&>'] });
  expect(missing.result.quality.required).toHaveLength(1);
  expect(missing.exitCode).toBe(2);
  const xml = junit(missing.result);
  expect(xml).toContain("&lt;");
  expect(xml).not.toMatch(/confirmed|no<|L0001/);
  expect(xml).toContain('errors="9"');
  expect(() => gate(dev, { require: [" "] })).toThrow(/nonempty/);
});

test("unscored and interrupted attempts block approval, every repeated check must pass", () => {
  const c = compareRuns(...pair(before, after));
  c.pairs[0].base = null;
  c.pairs[1].candidate!.grade!.checks.push({ name: "labeled", pass: false, detail: "private" });
  c.pairs[2].candidate!.grade!.checks.push({ name: "synthetic", pass: false, detail: "private" });
  c.pairs[3].candidate!.status = "timeout";
  c.pairs[4].candidate!.grade!.format = false;
  const q = correctness(c, ["synthetic"]);
  expect(q).toMatchObject({ status: "unknown", passed: 4, failed: 2, unknown: 3 });
  expect(JSON.stringify(q)).not.toContain("private");
});

test("diagnosis identifies repeated and intermittent problems without including tool data", () => {
  const run = pair(after, ["WWW", "WVV", "VVV"])[1];
  run.attempts[0].grade!.format = false;
  const diagnosis = diagnose(run);
  expect(diagnosis.result).toMatchObject({
    affectedCases: 2,
    intermittent: 1,
    recurring: 1,
    invalidFormat: 1,
  });
  expect(diagnosis.result.problems[0]).toMatchObject({
    caseId: "case-0",
    failed: 3,
    scored: 3,
    failedTokens: 300,
  });
  expect(diagnosis.result.action).toMatch(/output contract/);
  expect(diagnosis.text).not.toContain("confirmed");
});
