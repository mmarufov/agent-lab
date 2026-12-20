import { attemptSchema } from "../../packages/contracts/src/experiment";
import { expect, test } from "vitest";
import {
  checkSummary,
  describeChecks,
  requireChecks,
} from "../../packages/runner/src/checks";
import {
  verifyProviderEvidence,
  hash,
  identity,
  seal,
} from "../../packages/runner/src/trace";
import { compareRuns } from "../../packages/runner/src/compare";
import { decide } from "../../packages/runner/src/decision";
import { renderReport } from "../../packages/report/src";
import { pair } from "./reliability.fixture";

const observation = { before: "[]", after: "[]", changes: [] };
const host = {
  measurement: "instrumented",
  adapter: hash("test adapter"),
} as const;

function sample() {
  const runs = pair(["VV", "VV"], ["VW", "VV"], {
    measurement: "instrumented",
    tokens: null,
  });
  for (const run of runs) {
    run.manifest.adapter = host.adapter;
    run.manifest.identity = identity(run.manifest);
    run.attempts = run.attempts.map(({ evidence, ...attempt }, i) => {
      expect(evidence).toHaveLength(64);
      const after = run.manifest.variant === "candidate";
      const check = (name: string, pass = true) => ({
        name,
        pass,
        detail: "do not print this",
      });
      attempt.grade!.checks = [
        check("duplicate"),
        check("duplicate", attempt.verified),
        check("<script>html</script>", after),
        check("__proto__", false),
        ...(!after || i > 0 ? [check("partial")] : []),
      ];
      return seal(
        attemptSchema.omit({ evidence: true }).parse({
          ...attempt,
          answer: "Queued",
          calls: 0,
          usage: null,
          events: ["tool scan", "settled"],
          outcome:
            after && i === 1
              ? { ...observation, changes: ["insert", "delete"] }
              : observation,
        }),
        run.manifest,
      );
    });
  }
  return compareRuns(...runs);
}
test("paired checks group repeated names and distinguish undo from no writes", () => {
  const c = sample(),
    s = checkSummary(c);
  expect(s.observed).toEqual([0, 1, 2, 3]);
  expect(s.sameReplyDifferentEffects).toEqual([1]);
  expect(s.failedWithWrites).toEqual({ base: [], candidate: [1] });
  expect(s.checks[0]).toMatchObject({
    name: "duplicate",
    matched: 4,
    basePassed: 4,
    candidatePassed: 3,
    lost: [1],
  });
  expect(s.checks.find((x) => x.name === "partial")?.matched).toBe(3);
  expect(s.checks.find((x) => x.name === "__proto__")?.bothFailed).toEqual([
    0, 1, 2, 3,
  ]);
  expect(s.checks.find((x) => x.name.startsWith("<"))?.fixed).toHaveLength(4);
  expect(describeChecks(s)).toContain("case-0 #2");
  expect(JSON.stringify(s)).not.toContain("do not print");
  const page = renderReport(c);
  expect(page).toContain("Same reply, different effects · 1");
  expect(page).toContain("No model calls");
  expect(page).not.toContain("Token usage is unknown.");
  expect(page).toContain('href="#trial-1"');
  expect(page).not.toContain("<script>html</script>");
  expect(decide(c).action).not.toBe("promote");
});
test("required checks veto even inherited failures and reject unknown evidence", () => {
  const summary = checkSummary(sample());
  const fixed = "<script>html</script>";
  expect(requireChecks(summary, [fixed]).exitCode).toBe(0);
  expect(
    requireChecks(summary, [fixed, "duplicate", "duplicate"]),
  ).toMatchObject({
    exitCode: 1,
    required: [{ status: "pass" }, { status: "fail", failed: 1, passed: 3 }],
  });
  expect(requireChecks(summary, ["__proto__"])).toMatchObject({
    exitCode: 1,
    required: [{ status: "fail", failed: 4 }],
  });
  expect(
    requireChecks(summary, ["duplicate", "partial", "absent"]),
  ).toMatchObject({
    exitCode: 2,
    required: [
      { status: "fail" },
      { status: "unknown", missing: 1 },
      { status: "unknown", missing: 4 },
    ],
  });
  expect(() => requireChecks(summary, [" "])).toThrow();
  expect(() => requireChecks(summary, [])).toThrow();
});
test("no matched facts inferred from unscored, failed or missing attempts", () => {
  const c = sample();
  c.pairs[0].candidate = null;
  c.pairs[1].base!.status = "timeout";
  c.pairs[2].candidate!.grade!.checks.push({
    name: "labeled",
    pass: false,
    detail: "",
  });
  const s = checkSummary(c);
  expect(s.observed).toEqual([3]);
  expect(requireChecks(s, ["partial"]).exitCode).toBe(2);
  expect(s.checks.every((x) => x.matched === 1 && !x.lost.length)).toBe(true);
  expect(s.sameReplyDifferentEffects).toEqual([]);
});
test("offline outcomes are restricted to instrumented zero-call host adapters", () => {
  const a = sample().candidate.attempts[0];
  expect(() => verifyProviderEvidence(a, host)).not.toThrow();
  expect(() =>
    verifyProviderEvidence(a, { ...host, adapter: hash("process-v1") }),
  ).toThrow();
  expect(() =>
    verifyProviderEvidence(a, { ...host, measurement: "fixture" }),
  ).toThrow();
  expect(() =>
    verifyProviderEvidence(a, { ...host, measurement: "provider" }),
  ).toThrow();
  expect(() => verifyProviderEvidence({ ...a, calls: 1 }, host)).toThrow();
  expect(() =>
    verifyProviderEvidence(
      { ...a, outcome: { ...observation, after: "[1]" } },
      host,
    ),
  ).toThrow();
  expect(() =>
    verifyProviderEvidence(
      {
        ...a,
        usage: {
          input: 1,
          output: 0,
          cacheRead: 0,
          cacheWrite: 0,
          totalTokens: 1,
        },
      },
      host,
    ),
  ).toThrow();
});
