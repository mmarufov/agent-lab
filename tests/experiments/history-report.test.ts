import { createHash } from "node:crypto";
import { expect, test } from "vitest";
import { renderHistory } from "../../packages/report/src/history";
import { compareRuns } from "../../packages/runner/src/compare";
import { decide, harms } from "../../packages/runner/src/decision";
import { hash, identity, seal } from "../../packages/runner/src/trace";
import { pair } from "./reliability.fixture";

type History = Parameters<typeof renderHistory>[0];
const time = "2026-01-01T00:00:00Z";

// Only the tests use simulated provider traces. Exercise the actual decision and metrics.
function snapshot(arms = pair()): History {
  for (const run of arms) {
    run.manifest.adapter = hash("synthetic provider recorder");
    run.manifest.identity = identity(run.manifest);
    run.attempts = run.attempts.map(({ evidence, ...a }) => {
      expect(evidence).toBeTruthy();
      return seal(a, run.manifest);
    });
  }
  const c = compareRuns(...arms);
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
        time,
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

test("keeps the accepted version and measured comparison visible after rollback", () => {
  const data = snapshot();
  expect(data.current).toBe("v2");
  data.current = "v1";
  data.selections.push({ time, previous: "v2", version: "v1" });
  const page = renderHistory(data);
  expect(page).toContain("Current baseline · v1");
  expect(page).toContain("Rolled back from v2 to v1");
  expect(page).toContain('href="#run-0">Promoted from v1');
  expect(page).toContain("Promoted v2");
  expect(page).toContain("10 / 12</td><td>12 / 12");
  expect(page).toContain("Relative gain in verified answers <strong>20%");
  expect(page).toContain("2 task groups · 6 trials per case");
});

test("explains a rejection and targets the failed run and case for inspection", () => {
  const data = snapshot(pair(["VV", "VV"], ["WV", "VV"], { split: "dev" }));
  const { base, candidate } = data.iterations[0];
  const page = renderHistory(data);
  expect(page).toContain("Rejected");
  expect(page).toContain("Fewer verified results on case-0.");
  expect(page).toContain("case-0 · Trial 1");
  expect(page).toContain("agent-lab inspect " + candidate + " --case case-0");
  expect(page).toContain("agent-lab report " + base + " " + candidate);
  expect(page).toContain("agent-lab restore " + candidate);
  expect(page).not.toContain("Promoted v2");
});

test("labels held fixture data and missing usage without estimating gains", () => {
  const page = renderHistory(
    snapshot(pair(undefined, undefined, { measurement: "fixture", tokens: null })),
  );
  expect(page).toContain("Held");
  expect(page).toContain("Synthetic fixture");
  expect(page).toContain("Unknown");
  expect(page).not.toContain("Relative gain in verified answers");
});

test("distinguishes an empty history and stopped work from a scored decision", () => {
  expect(
    renderHistory({ current: null, iterations: [], versions: [], selections: [], pending: null }),
  ).toContain("No saved iterations");
  const data = snapshot(pair(["VV"], ["WV"], { split: "dev" }));
  const i = data.iterations[0];
  i.status = "pending";
  i.completed = 2;
  delete i.decision;
  data.pending = i.base;
  const pending = renderHistory(data);
  expect(pending).toContain("--split dev --resume " + i.base);
  expect(pending).toContain("2 / 4 attempts recorded");
  expect(pending).not.toContain("<table");
  i.maxTokens = 100;
  i.spendUnknown = true;
  const blocked = renderHistory(data);
  expect(blocked).toContain("agent-lab abandon " + i.base);
  expect(blocked).not.toContain("--resume");
  data.pending = null;
  i.status = "abandoned";
  const stopped = renderHistory(data);
  expect(stopped).toContain("Regression observed");
  expect(stopped).not.toContain("--resume");
});

test("blocks likely credentials, escapes record text and pins only the embedded stylesheet", () => {
  const data = snapshot();
  const i = data.iterations[0];
  i.hypothesis = "</p><script>alert(1)</script>&\u202e";
  i.decision!.reasons.push("<img src=x>");
  const page = renderHistory(data);
  expect(page).toContain("&lt;script&gt;alert(1)&lt;/script&gt;&amp;\\u202e");
  expect(page).toContain("&lt;img src=x&gt;");
  expect(page).not.toMatch(/<script|<img|https?:\/\//);
  const style = page.match(/<style>([\s\S]+)<\/style>/)![1];
  const hash = createHash("sha256").update(style).digest("base64");
  expect(page).toContain("default-src 'none'; style-src 'sha256-" + hash + "'");
  i.hypothesis = "Authorization: Bearer example";
  expect(() => renderHistory(data)).toThrow(/credential/);
});
