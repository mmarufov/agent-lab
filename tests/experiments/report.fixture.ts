import type { renderHistory } from "../../packages/report/src/history";
import { decide, harms } from "../../packages/runner/src/decision";
import { compareRuns } from "../../packages/runner/src/compare";
import { hash, identity, seal } from "../../packages/runner/src/trace";
import { attemptSchema, manifestSchema } from "../../packages/contracts/src/experiment";
import type { Attempt, Comparison, Run, Totals } from "../../packages/contracts/src/experiment";

// Synthetic hostile renderer input, independent of any recorded example or benchmark.
export const hostile = '</pre><img src="https://invalid.invalid/x"><script>alert(1)</script>&\u001b[31m\u202e';
export function interrupted(): Comparison {
  const hash = "a".repeat(64);
  const source = "L0001 first\nL0002 " + hostile;
  const base: Attempt = {
    id: "before", caseId: "sample", trial: 1, status: "complete", error: null, elapsedMs: 3,
    startedAt: "2026-01-01T00:00:00Z", answer: hostile, verified: false, usage: null, calls: 2,
    events: ["tool", hostile], evidence: hash,
    tools: [{ id: hostile, name: "scan", args: { path: hostile }, result: source, error: false, sent: null }],
    grade: {
      correct: false, citations: false, unsupported: true, format: false, abstained: false,
      checks: [{ name: "answer", detail: hostile, pass: false }],
      refs: [{ line: 2, quote: hostile, toolId: hostile }],
    },
  };
  const run: Run = {
    manifest: {
      version: 1, id: "base", variant: "base", split: "dev", identity: hash, task: hostile, trials: 1,
      timeoutMs: 100, seed: 1, measurement: "fixture", runtime: hostile, verifier: hash, adapter: hash,
      base: hash, sourceHash: hash, proposal: null,
      cases: [{ id: "sample", group: "test", source, sourceHash: hash, labelsHash: hash }],
    },
    attempts: [base],
  };
  const missing: Totals = {
    attempts: 0, verified: 0, correct: 0, citations: 0, format: 0, unsupported: 0, abstained: 0,
    timeouts: 0, tokens: null, perVerified: null, calls: 0, tools: 0, elapsedMs: 0,
  };
  return {
    version: 1, policy: 2, id: "incomplete", verdict: "inconclusive", reasons: ["Missing candidate", hostile],
    base: run, candidate: {
      manifest: { ...run.manifest, id: "after", variant: "candidate",
        proposal: { parent: hash, hash, path: hostile, diff: hostile, hypothesis: hostile } },
      attempts: [],
    },
    totals: { base: { ...missing, attempts: 1, unsupported: 1, calls: 2, tools: 1, elapsedMs: 3 }, candidate: missing },
    expected: 1, savings: null, withoutLargest: null, interval: null, wins: 0, ties: 0, losses: 0,
    regressions: [], improvements: [], pairs: [{ caseId: "sample", trial: 1, base, candidate: null }],
  };
}

// A deterministic layout stress case. Compute the comparison using the same
// pairing rules as production so unsupported and format-only failures differ.
export function repeated(mode: "pass" | "regression" | "missing") {
  const fixture = interrupted();
  const cases = Array.from({ length: 16 }, (_, i) => {
    const source = "L0001 data " + "ü".repeat(i * 100) + "\nL0002 match";
    return { id: "task-" + i, group: "group-" + i, source, sourceHash: hash(source), labelsHash: hash("synthetic") };
  });
  function build(side: "base" | "candidate"): Run {
    const candidate = side === "candidate";
    const manifest = manifestSchema.parse({ ...fixture[side].manifest, trials: 3, cases });
    manifest.base = manifest.sourceHash = hash("baseline\n");
    if (manifest.proposal) {
      manifest.proposal.parent = manifest.base;
      manifest.sourceHash = manifest.proposal.hash = hash("candidate\n");
      manifest.proposal.path = "example.ts";
      manifest.proposal.diff = "--- a/example.ts\n+++ b/example.ts\n@@ -1,1 +1,1 @@\n-baseline\n+candidate\n";
    }
    manifest.identity = identity(manifest);
    const attempts = cases.flatMap(({id, source}, task) => [1, 2, 3].flatMap(trial => {
      const last = candidate && task === 15 && trial === 3;
      if (last && mode === "missing") return [];
      const unsupported = last && mode === "regression";
      const format = !(candidate && task === 15 && trial === 2);
      const input = candidate ? 9 : 19;
      const clock = 6 * task + 2 * trial + Number(candidate === (trial % 2 === 0));
      return [seal(attemptSchema.omit({evidence:true}).parse({
        status: "complete", error: null, calls: 0, caseId: id, trial, id: side + "-" + id + "-" + trial,
        startedAt: new Date(Date.UTC(2026, 0, 1, 0, 0, clock)).toISOString(),
        elapsedMs: (candidate ? 5 : 10) * trial,
        usage: { input, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: input + 1 },
        tools: [{ id: "tool", name: "read", args: {}, result: source, sent: null, error: false }],
        events: ["tool tool", "settled"], verified: !unsupported,
        answer: unsupported ? "unrelated" : format ? "match" : "match!",
        grade: {
          correct: !unsupported, citations: true, format, unsupported, abstained: false,
          checks: [{ name: "outcome", pass: !unsupported, detail: "Synthetic test" }],
          refs: [{line: 2, quote: "match", toolId: "tool"}],
        },
      }), manifest)];
    }));
    return { manifest, attempts };
  }
  return compareRuns(build("base"), build("candidate"));
}

// Only the tests use simulated provider traces. Exercise the actual decision and metrics.
export function reportComparison(arms: [Run, Run]) {
  for (const run of arms) {
    run.manifest.adapter = hash("synthetic provider recorder");
    run.manifest.identity = identity(run.manifest);
    run.attempts = run.attempts.map(({ evidence, ...a }) => {
      if (!evidence) throw Error("Unsealed test fixture.");
      return seal(a, run.manifest);
    });
  }
  return compareRuns(...arms);
}

export function reportHistory(c: Comparison): Parameters<typeof renderHistory>[0] {
  const decision = decide(c);
  const { base, candidate, split } = decision.evidence;
  const digest = c.candidate.manifest.sourceHash;
  const version = decision.action === "promote" ? "v2" : undefined;
  const planned = 2 * c.expected;
  return {
    current: version ?? "v1",
    pending: null,
    selections: [],
    versions: [
      { name: "v1", parent: null, digest: c.base.manifest.base, from: candidate },
      ...(version ? [{ name: version, parent: "v1", digest, from: candidate }] : []),
    ],
    iterations: [
      {
        parent: "v1",
        time: "2026-01-01T00:00:00Z",
        base,
        candidate,
        digest,
        hypothesis: "Change the instructions",
        split,
        status: decision.action,
        planned,
        completed: planned,
        decision,
        version,
        observedHarm: Object.values(harms(c)).some(Boolean),
      },
    ],
  };
}
