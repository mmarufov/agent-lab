import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { usageCommand } from "../../packages/cli/src/usage";
import { attemptSchema, type Usage } from "../../packages/contracts/src/experiment";
import { verifyBundle } from "../../packages/runner/src/bundle";
import { hash } from "../../packages/runner/src/trace";
import { tokenBreakdown } from "../../packages/runner/src/usage";
import { pair } from "./reliability.fixture";
import { reportComparison } from "./report.fixture";

// Offline replay of real receipts. The first calls were matched. All the
// observed token difference came after returning the tool result.
test.each([
  { path: "validation", expected: 16, before: 12, after: 12, first: 4370, later: [18150, 6520] },
  { path: "follow-up/validation", expected: 24, before: 11, after: 22, first: 6544, later: [9651, 8750] },
])("reconciles every call on the recorded SDK study $path", ({ path, expected, before, after, first, later }) => {
  const bundle = "packages/cli/vercel-study/" + path;
  const comparison = verifyBundle(bundle);
  const { result, text } = usageCommand(comparison, bundle);
  expect(result).toMatchObject({
    measurement: "provider", expected, selection: "promote",
    quality: { scored: expected, base: before, candidate: after, wins: after - before, losses: 0 },
    delta: later[1] - later[0],
  });
  for (const [i, arm] of (["base", "candidate"] as const).entries()) {
    const usage = result[arm];
    expect(usage).toMatchObject({
      calls: 2 * expected, attempts: expected, missing: 0,
      first: { totalTokens: first }, later: { totalTokens: later[i] },
      total: { totalTokens: comparison.totals[arm].tokens },
    });
    for (const key of Object.keys(usage.total!) as (keyof Usage)[]) {
      expect(usage.first![key] + usage.later![key]).toBe(usage.total![key]);
    }
  }
  expect(result.trials).toHaveLength(expected);
  expect(result.trials.reduce((sum, t) => sum + t.delta!, 0)).toBe(result.delta);
  expect(result.changePercent).toBeCloseTo(100 * result.delta! / (first + later[0]));
  expect(text).toContain("First calls");
  expect(text).toContain("Later calls");
  expect(text).toContain("report " + bundle);
  expect(JSON.stringify(result)).not.toContain("BLOCK ");
});

// Synthetic recorder data below exercises edge cases only.
const usage = (input: number): Usage => ({ input, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: input });

function withRetry() {
  const arms = pair(["V"], ["V"]);
  const a = arms[1].attempts[0];
  const files = (scan: string) => [
    { id: "scan", name: "attachment", args: { file: "context" }, result: scan, sent: scan, error: false },
    { id: "target", name: "attachment", args: { file: "target" }, result: "old", sent: "old", error: false },
  ];
  const events = ["context scan", "context target", "assistant stop", "settled"];
  arms[1].attempts[0] = attemptSchema.parse({
    ...a, events, tools: files(arms[1].manifest.cases[0].source), usage: usage(100),
    retry: {
      target: "target", reason: "unchanged", lastUsage: usage(77),
      first: { answer: "old", providerAnswer: "old", tools: files("short"), events, calls: 1, usage: usage(23) },
    },
  });
  return arms;
}

test("charges both retry sessions once and keeps totals-only legacy turns unattributed", () => {
  const { result, text } = usageCommand(reportComparison(withRetry()));
  expect(result.base).toMatchObject({ calls: 2, first: null, later: null, total: usage(100) });
  expect(result.candidate).toMatchObject({
    attempts: 1, calls: 2, total: usage(100), first: usage(23), later: usage(77),
  });
  expect(result.delta).toBe(0);
  expect(text).toContain("unchanged");
  expect(text).not.toMatch(/First calls|Later calls/);
});

test("a single call needs no split receipt and every later call counts even on failure", () => {
  const arms = pair(["V"], ["W"]);
  const [before, after] = arms.map(run => run.attempts[0]);
  before.calls = 1;
  before.tools[0] = { ...before.tools[0], name: "attachment", args: { file: "context" } };
  before.events = ["context scan", "assistant stop", "settled"];
  after.calls = 3;
  after.tools.push({ ...after.tools[0], id: "lookup" });
  after.events.splice(2, 0, "assistant toolUse", "tool lookup");
  const final = { input: 12, output: 3, cacheRead: 7, cacheWrite: 2, totalTokens: 24 };
  after.callUsage = [usage(40), usage(36), final];
  after.usage = { ...final, input: 88, totalTokens: 100 };
  arms[1].attempts[0] = attemptSchema.parse(after);
  expect(tokenBreakdown(reportComparison(arms))).toMatchObject({
    base: { calls: 1, first: usage(100), later: usage(0) },
    candidate: { calls: 3, first: usage(40), later: { ...final, input: 48, totalTokens: 60 } },
    delta: 0, quality: { losses: 1 },
  });
});

test("retry accounting is still validated if the verifier failed", () => {
  const arms = withRetry();
  const attempt = arms[1].attempts[0];
  Object.assign(attempt, { grade: null, verified: false, error: "verification failed", status: "error" });
  expect(tokenBreakdown(reportComparison(arms))).toMatchObject({
    delta: null, candidate: { total: usage(100), first: usage(23), later: usage(77) },
  });
  attempt.retry!.lastUsage = usage(700);
  expect(() => reportComparison(arms)).toThrow(/Retry requires two fully billed provider calls/);
});

test("zero-token provider calls cannot be reported as a 100% saving", () => {
  const { result, text } = usageCommand(reportComparison(pair(["V"], ["V"], { tokens: 0 })));
  expect(result).toMatchObject({
    delta: null, changePercent: null, candidate: { missing: 1, calls: 2, total: null },
    trials: [{ before: 100, after: null, delta: null, outcome: "kept" }],
  });
  expect(text).not.toMatch(/% fewer|Largest changes/);
  const fixture = reportComparison(pair(["V"], ["V"], { tokens: 0, measurement: "fixture" }));
  expect(tokenBreakdown(fixture).candidate.total).toEqual(usage(0));
});

test("fast local runs keep millisecond precision without token receipts", () => {
  const { result, text } = usageCommand(reportComparison(pair(["W"], ["V"],
    { measurement: "instrumented", tokens: null, time: 103 })));
  expect(result).toMatchObject({
    base: { elapsedMs: 100 }, candidate: { elapsedMs: 103 }, changePercent: null,
  });
  expect(text).toMatch(/Elapsed time +100 ms +→ +103 ms/);
});

test("one missing receipt suppresses the arm total without losing measured or graded trials", () => {
  const arms = pair(["VV"], ["VW"], { tokens: 60 });
  arms[1].attempts[0].usage = null;
  const { result, text } = usageCommand(reportComparison(arms));
  expect(result).toMatchObject({
    delta: null, changePercent: null, quality: { scored: 2, losses: 1 },
    candidate: { attempts: 2, missing: 1, total: null, first: null, later: null },
  });
  expect(result.trials).toMatchObject([
    { trial: 2, before: 100, after: 60, delta: -40, outcome: "lost" },
    { trial: 1, before: 100, after: null, delta: null, outcome: "kept" },
  ]);
  expect(text).toContain("unknown");
  expect(text).not.toContain("% fewer");
});

test("unlabeled and absent trials cannot establish a saving or a lost pass", () => {
  const arms = pair(["VV"], ["WW"], { tokens: 25 });
  arms[1].attempts[0].grade!.checks.push({ name: "labeled", pass: false, detail: "unscored" });
  arms[1].attempts.pop();
  const { result } = usageCommand(reportComparison(arms));
  expect(result).toMatchObject({
    delta: null, changePercent: null, quality: { scored: 0, losses: 0 },
    candidate: { attempts: 1, total: usage(25) },
    trials: [
      { after: 25, delta: null, outcome: "unscored" },
      { after: null, delta: null, outcome: "unscored" },
    ],
  });
  arms[1].attempts.pop();
  expect(tokenBreakdown(reportComparison(arms)).candidate.total).toBeNull();
});

test("ranks by magnitude then case and trial, preserving regressions and failed attempts", () => {
  const arms = pair(["VW", "WV", "WW"], ["WV", "WV", "VV"]);
  const totals = [60, 140, 50, 115, 140, 65];
  arms[1].attempts.forEach((a, i) => { a.usage = usage(totals[i]); });
  arms[1].attempts.reverse();
  const { result, text, exitCode } = usageCommand(reportComparison(arms));
  expect(exitCode).toBe(0);
  expect(result.selection).toBe("reject");
  expect(result.delta).toBe(-30);
  expect(result.trials.map(t => [t.caseId, t.trial, t.delta, t.outcome])).toEqual([
    ["case-1", 1, -50, "failed both"],
    ["case-0", 1, -40, "lost"],
    ["case-0", 2, 40, "fixed"],
    ["case-2", 1, 40, "fixed"],
    ["case-2", 2, -35, "fixed"],
    ["case-1", 2, 15, "kept"],
  ]);
  expect(text).toContain("Review lost passes");
  expect(text).toContain("+40 tokens");
  expect(text).not.toContain("case-1 / 2");
});

test("fixture units remain visibly synthetic", () => {
  const { text, result } = usageCommand(verifyBundle("packages/cli/demo"));
  expect(result.measurement).toBe("fixture");
  expect(text).toContain("synthetic units");
  expect(text).not.toContain("provider usage");
});

test("the CLI rejects a broken checksum and a rehashed inconsistent comparison before printing usage", () => {
  const directory = mkdtempSync(join(tmpdir(), "lab-usage-"));
  try {
    const comparison = verifyBundle("packages/cli/demo");
    comparison.totals.base.tokens = 1;
    const data = JSON.stringify(comparison) + "\n";
    writeFileSync(join(directory, "comparison.json"), data);
    for (const digest of [hash("unrelated"), hash(data)]) {
      writeFileSync(join(directory, "SHA256SUMS"), digest + "  comparison.json\n");
      const child = spawnSync(process.execPath, ["--import", "tsx", "scripts/lab.ts", "usage", directory, "--json"], {
        encoding: "utf8", timeout: 5000,
      });
      expect(child.status, child.stderr).toBe(2);
      const envelope = JSON.parse(child.stdout);
      expect(envelope.error.message).toMatch(/checksum mismatch|does not match the evidence/);
      expect(envelope).not.toHaveProperty("result");
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
