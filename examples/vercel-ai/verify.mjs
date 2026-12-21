// Offline replay. Do not import a grader, run the SDK or execute bundle code.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { checks } from "./checks.mjs";
import { pulls } from "./follow-up/pulls.mjs";
import { entries } from "./prepare.mjs";

const suiteFor = dir => JSON.parse(readFileSync(new URL(dir + "agent-lab.cases.json", import.meta.url)));
const study = fileURLToPath(new URL("../../packages/cli/vercel-study/", import.meta.url));
const sha = text => createHash("sha256").update(text).digest("hex");
const fields = ["id", "name", "required", "current", "status", "conclusion"];

// The cases have fixed, hand-written labels. Cross-check each against the
// complete snapshot, independently of the hook and Agent Lab's exact grader.
export function verdict(rows) {
  const relevant = rows.filter(r => r.required && r.current);
  assert.ok(relevant.length > 0, "Missing required checks");
  const first = relevant.find(r => r.status !== "completed" || r.conclusion !== "success");
  return first ? "BLOCK " + first.id : "CLEAR";
}

// For the new cohort, reconstruct the six fields directly from the independent
// source rows. Use the complete set to derive labels before checking any filter.
function followUpRows(pr) {
  return pulls[pr][1].map(([id, name, state, flag]) => {
    const pending = state === "queued" || state === "in_progress";
    return {
      id, name, required: flag !== "optional", current: flag !== "stale",
      status: pending ? state : "completed", conclusion: pending ? null : state,
    };
  });
}

function checkAttempt(a, item, variant, followUp) {
  assert.equal(a.status, "complete");
  assert.equal(a.error, null);
  assert.equal(a.calls, 2);
  assert.equal(a.tools.length, 2);
  const [input, lookup] = a.tools;
  const pr = Number(item.id.slice(3));
  assert.equal(input.name, "attachment");
  assert.equal(input.sent, item.input);
  assert.equal(input.result, item.input);
  assert.equal(lookup.name, "checks");
  assert.equal(lookup.error, false);
  assert.deepEqual(lookup.args, { pr });
  assert.equal(lookup.result, lookup.sent);
  const full = followUp ? followUpRows(pr) : checks(pr);
  const rows = JSON.parse(lookup.sent);
  let expectedRows = full;
  if (variant === "candidate") {
    expectedRows = followUp ? full.filter(row => row.current && row.required)
      : full.map(row => Object.fromEntries(fields.map(key => [key, row[key]])));
  }
  assert.deepEqual(rows, expectedRows);
  assert.equal(verdict(full), item.expected);
  assert.equal(verdict(rows), item.expected);

  assert.equal(a.callUsage.length, 2);
  const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0 };
  for (const turn of a.callUsage) {
    for (const name of Object.keys(usage)) {
      assert.ok(Number.isSafeInteger(turn[name]) && turn[name] >= 0);
      usage[name] += turn[name];
    }
    assert.ok(turn.output > 0 && turn.input + turn.cacheRead > 0);
    assert.equal(turn.cacheWrite, 0);
    assert.equal(turn.totalTokens, turn.input + turn.cacheRead + turn.output);
  }
  assert.deepEqual(a.usage, usage);
  const pass = a.answer === item.expected;
  assert.equal(a.verified, pass);
  assert.equal(a.grade.correct, pass);
  return pass;
}

export function readBundle(dir = join(study, "validation")) {
  const bytes = readFileSync(join(dir, "comparison.json"));
  assert.equal(readFileSync(join(dir, "SHA256SUMS"), "utf8"), sha(bytes) + "  comparison.json\n");
  return JSON.parse(bytes);
}

export function verify(data) {
  const { base, pairs } = data;
  const followUp = base.manifest.objective === "reliability";
  const suite = suiteFor(followUp ? "follow-up/" : "");
  const split = base.manifest.split;
  const cases = suite.cases.filter(item => item.split === split);
  assert.ok(cases.length > 0);
  const sources = entries(followUp);
  // The CLI stores both whole files in one unified diff. Check the recorded
  // text itself as well as the digests in each manifest.
  const proposal = data.candidate.manifest.proposal;
  const lines = proposal.diff.split("\n").slice(3);
  assert.equal(proposal.parent, sha(sources.base));
  assert.equal(proposal.hash, sha(sources.candidate));
  assert.equal(base.manifest.proposal, null);
  for (const [prefix, text] of [["-", sources.base], ["+", sources.candidate]]) {
    const recorded = lines.filter(line => line.startsWith(prefix)).map(line => line.slice(1));
    assert.equal(recorded.join("\n") + "\n", text);
  }
  const expectedCount = cases.length * suite.trials;
  assert.equal(data.expected, expectedCount);
  assert.equal(pairs.length, expectedCount);
  const result = {
    study: followUp ? "filter" : "projection", split,
    requests: cases.length, pairs: expectedCount, wins: 0, losses: 0,
  };
  result.ruleMatches = cases.filter(({ id, expected }) => {
    const pr = Number(id.slice(3));
    return verdict(followUp ? followUpRows(pr) : checks(pr)) === expected;
  }).length;
  assert.equal(result.ruleMatches, cases.length);
  const attempts = { base: [], candidate: [] };
  const ids = new Set();
  for (const variant of ["base", "candidate"]) {
    const { manifest: m, attempts: list } = data[variant];
    assert.equal(m.variant, variant);
    assert.equal(m.measurement, "provider");
    assert.equal(m.objective ?? "efficiency", followUp ? "reliability" : "efficiency");
    assert.equal(m.task, suite.task);
    assert.equal(m.trials, suite.trials);
    assert.equal(m.split, split);
    assert.equal(m.sourceHash, sha(sources[variant]));
    assert.equal(m.base, sha(sources.base));
    assert.equal(m.series.lock, sha(sources.candidate));
    for (const key of ["runtime", "adapter", "verifier", "identity", "seed", "series"])
      assert.deepEqual(m[key], base.manifest[key]);
    assert.equal(m.series[variant], m.id);
    const runtime = JSON.parse(m.runtime.slice(m.runtime.indexOf("{")));
    assert.equal(runtime.framework, "vercel-ai");
    assert.deepEqual(m.cases, cases.map(({ id, input, expected }) => ({
      id, group: id, source: "L0001 " + input, sourceHash: sha("L0001 " + input),
      labelsHash: sha(JSON.stringify({ expected }) + "\n"),
    })));
    assert.equal(list.length, expectedCount);
    const manifestHash = sha(JSON.stringify(m));
    const metrics = { attempts: list.length, verified: 0, tokens: 0, calls: 0, elapsedMs: 0 };
    const errors = { falseBlock: 0, falseClear: 0, wrongRun: 0, invalidFormat: 0 };
    for (const item of cases) for (let trial = 1; trial <= suite.trials; trial++) {
      const a = list.find(a => a.caseId === item.id && a.trial === trial);
      assert.ok(a && !ids.has(a.id), "Missing or duplicate trial");
      ids.add(a.id);
      assert.ok(Number.isSafeInteger(a.elapsedMs) && a.elapsedMs > 0);
      if (checkAttempt(a, item, variant, followUp)) metrics.verified++;
      else if (!/^(CLEAR|BLOCK [0-9]+)$/.test(a.answer)) errors.invalidFormat++;
      else if (a.answer === "CLEAR") errors.falseClear++;
      else if (item.expected === "CLEAR") errors.falseBlock++;
      else errors.wrongRun++;
      const { evidence, ...trialRecord } = a;
      assert.equal(evidence, sha(JSON.stringify([manifestHash, trialRecord])));
      metrics.tokens += a.usage.totalTokens;
      metrics.calls += a.calls;
      metrics.elapsedMs += a.elapsedMs;
      attempts[variant].push(a);
    }
    metrics.perVerified = metrics.verified ? metrics.tokens / metrics.verified : null;
    for (const [key, value] of Object.entries(metrics)) assert.equal(data.totals[variant][key], value);
    result[variant] = { ...metrics, errors };
  }
  const failures = [];
  for (const [i, before] of attempts.base.entries()) {
    const after = attempts.candidate[i];
    const { caseId, trial } = before;
    assert.deepEqual(pairs[i], { caseId, trial, base: before, candidate: after });
    if (before.verified && !after.verified) result.losses++;
    if (!before.verified && after.verified) result.wins++;
    if (!before.verified || !after.verified) {
      const expected = cases.find(c => c.id === caseId).expected;
      failures.push({ caseId, trial, expected, base: before.answer, candidate: after.answer });
    }
  }
  assert.equal(result.wins, data.wins);
  assert.equal(result.losses, data.losses);
  assert.equal(data.ties, expectedCount - result.wins - result.losses);
  result.fewerTokensPercent = 100 * (1 - result.candidate.tokens / result.base.tokens);
  if (result.base.verified && result.candidate.verified) {
    result.savingsPerVerifiedPercent = 100 * (1 - result.candidate.perVerified / result.base.perVerified);
    assert.ok(Math.abs(data.savings - result.savingsPerVerifiedPercent) < 1e-8);
  }
  return { ...result, failures };
}

export function verifyAll() {
  const ids = new Set();
  const prompts = new Set();
  return ["development", "validation", "follow-up/development", "follow-up/validation"].map(dir => {
    const data = readBundle(join(study, dir));
    assert.equal(data.base.manifest.split, dir.endsWith("validation") ? "final" : "dev");
    assert.equal(data.base.manifest.objective === "reliability", dir.startsWith("follow-up"));
    for (const { id, source } of data.base.manifest.cases) {
      assert.ok(!ids.has(id) && !prompts.has(source), "Reused PR or prompt");
      ids.add(id);
      prompts.add(source);
    }
    return verify(data);
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const report = process.argv[2] === "--all" ? verifyAll() : verify(readBundle(process.argv[2]));
  console.log(JSON.stringify(report, null, 2));
}
