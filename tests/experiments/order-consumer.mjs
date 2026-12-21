// Node-only consumer. The supplied portable file provides its built-in demo
// lineage. All scores, measurements and attempts below are synthetic.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const hash = value => createHash("sha256")
  .update(typeof value === "string" ? value : JSON.stringify(value)).digest("hex");

function record(cwd, demo, variant, order) {
  const { version, id, task, timeoutMs, seed, verifier, base, sourceHash, proposal } = demo[variant].manifest;
  const cases = order.map(i => {
    const id = "case-" + i, source = "L0001 confirmed " + i;
    return { id, group: id, source, sourceHash: hash(source), labelsHash: hash("synthetic") };
  });
  const split = "final", trials = 2, measurement = "provider", objective = "reliability";
  const runtime = "simulation", adapter = hash("synthetic policy test");
  const identity = hash({
    version, split, task, trials, timeoutMs, seed, measurement, objective, runtime, verifier, adapter, base, cases,
  });
  const series = {
    base: demo.base.manifest.id, candidate: demo.candidate.manifest.id, lock: demo.candidate.manifest.sourceHash,
  };
  const manifest = {
    version, id, variant, split, identity, task, trials, timeoutMs, seed, measurement, objective, runtime,
    verifier, adapter, base, sourceHash, proposal, series, cases,
  };
  const dir = join(cwd, ".agent-lab", id);
  mkdirSync(join(dir, "attempts"), { recursive: true });
  writeFileSync(join(dir, "manifest.json"), JSON.stringify(manifest));
  const digest = hash(manifest);
  for (const { id: caseId, source } of cases) {
    for (const trial of [1, 2]) {
      const verified = variant === "candidate" || trial === 1 || !["case-0","case-1","case-2"].includes(caseId);
      const answer = verified ? source : "C";
      const row = {
        id: variant + "-" + caseId + "-" + trial, caseId, trial, status: "complete", error: null,
        elapsedMs: 100, startedAt: "2026-01-01T00:00:00Z", answer, providerAnswer: answer,
        tools: [{ id: "scan", name: "read", args: {}, result: source, error: false, sent: source }],
        usage: { input: 100, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 100 },
        calls: 2,
        grade: {
          correct: true, citations: verified, format: true, unsupported: false, abstained: false,
          checks: [{ name: "synthetic", pass: verified, detail: verified ? "V" : "C" }],
          refs: verified ? [{ line: 1, quote: "confirmed", toolId: "scan" }] : [],
        },
        verified, events: ["assistant toolUse", "tool scan", "assistant stop", "settled"],
      };
      writeFileSync(join(dir, "attempts", caseId + "-" + trial + ".json"),
        JSON.stringify({ ...row, evidence: hash([digest, row]) }));
    }
  }
  return id;
}

export function verifyOrder(portable, scratch) {
  const cwd = mkdtempSync(join(scratch, "lab-orders-"));
  function cli(code, ...args) {
    const p = spawnSync(process.execPath, [portable, ...args, "--json"], {
      cwd, env: { HOME: cwd, TMPDIR: cwd, NO_COLOR: "1" }, encoding: "utf8", timeout: 30000,
    });
    assert.ifError(p.error);
    const { result, exitCode, error } = JSON.parse(p.stdout);
    assert.ifError(error);
    assert.equal(p.status, code, args.join(" ") + " " + p.stderr);
    assert.equal(exitCode, code);
    return result;
  }
  const demo = cli(0, "demo").comparison;
  function check(...args) {
    const result = cli(2, "gate", ...args, "--release");
    assert.equal(result.policy, 2);
    assert.equal(result.quality.passed, 18);
    assert.equal(result.delta.baseVerified, 15);
    assert.equal(result.delta.candidateVerified, 18);
    assert.equal(result.selection, "hold");
    assert.equal(result.status, "unknown");
    assert.match(result.selectionReasons.join(" "), /positive lower bound/);
    return result;
  }
  const comparisons = new Set();
  for (let i = 0; i < 7; i++)
    for (let j = i + 1; j < 8; j++)
      for (let k = j + 1; k < 9; k++) {
        let improved = 0, unchanged = 3;
        const order = Array.from({ length: 9 }, (_, n) => [i, j, k].includes(n) ? improved++ : unchanged++);
        const ids = ["base", "candidate"].map(v => record(cwd, demo, v, order));
        const { comparison } = check(...ids);
        comparisons.add(comparison);
        if (i !== 0 || j !== 1 || k !== 3) continue;

        // Restore the exact version-1 statistics for this formerly passing order.
        cli(0, "export", ...ids, "--out", "old");
        const path = join(cwd, "old", "comparison.json");
        const c = JSON.parse(readFileSync(path, "utf8"));
        assert.equal(c.reliability.interval[0], 0);
        delete c.policy;
        c.verdict = "ship";
        c.reasons = ["At least 20% more verified answers within the 10% token and time limits, with no lost verified answers or new unsupported claims. Review before adoption."];
        c.savings = 16.666666666666664;
        c.interval = [5.555555555555558, 33.333333333333336];
        c.reliability.interval = [5.555555555555555, 33.333333333333336];
        const data = JSON.stringify(c) + "\n";
        writeFileSync(path, data);
        writeFileSync(join(cwd, "old", "SHA256SUMS"), hash(data) + "  comparison.json\n");
        const checked = check("old");
        assert.equal(checked.comparison, comparison);
        assert.equal(checked.recordedVerdict, "ship");
        const report = cli(0, "report", "old", "--out", "historical.html");
        assert.equal(report.comparison.verdict, "ship");
        assert.equal(report.policy, 2);
        assert.equal(report.selection, "hold");
        const html = readFileSync(join(cwd, "historical.html"), "utf8");
        assert.match(html, /Recorded verdict \(policy 1\) · ship/);
        assert.match(html, /<h1 class="wait">hold<\/h1>|<h1 class="wait">inconclusive<\/h1>/);
      }
  assert.equal(comparisons.size, 84);
}
