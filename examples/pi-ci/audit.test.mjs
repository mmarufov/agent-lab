import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { open, seal } from "./collect.mjs";
import { hash } from "./prepare.mjs";
import { recompute } from "./recompute.mjs";

test("private case cache authenticates its contents and refuses overwrites", () => {
  const dir = mkdtempSync(join(tmpdir(), "lab-lock-"));
  try {
    const file = join(dir, "holdout.bin"),
      key = randomBytes(32);
    seal(file, key, { id: "private-control" });
    assert.deepEqual(open(file, key), { id: "private-control" });
    assert.throws(() => seal(file, key, {}));
    assert.throws(() => open(file, randomBytes(32)));
    const bytes = readFileSync(file);
    bytes[bytes.length - 1] ^= 1;
    writeFileSync(file, bytes);
    assert.throws(() => open(file, key));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

function fixture({
  split = "final",
  paired = true,
  measurement = "provider",
} = {}) {
  const cases = ["one", "second"].map((id) => {
    const source = "L0001 " + id + "\n";
    return { id, group: id, source, sourceHash: hash(source) };
  });
  const arms = {};
  const totals = {};
  for (const variant of ["base", "candidate"]) {
    const base = variant === "base";
    const manifest = {
      cases,
      trials: 1,
      id: variant,
      variant,
      identity: hash("inputs"),
      measurement,
      split,
      ...(paired
        ? {
            series: {
              base: "base",
              candidate: "candidate",
              lock: hash("candidate"),
            },
          }
        : {}),
      sourceHash: hash(variant),
      proposal: base ? null : { parent: hash("base"), hash: hash(variant) },
    };
    const attempts = cases.map(({ id }, i) => {
      const input = base ? 100 : i === 0 ? 70 : 30;
      const row = {
        id: variant + id,
        caseId: id,
        trial: 1,
        grade: {
          correct: true,
          citations: true,
          format: true,
          unsupported: false,
          abstained: false,
        },
        status: "complete",
        calls: 1,
        tools: [],
        elapsedMs: 1,
        verified: true,
        usage: {
          input,
          output: 0,
          cacheRead: 0,
          cacheWrite: 0,
          totalTokens: input,
        },
      };
      return {
        ...row,
        evidence: hash(JSON.stringify([hash(JSON.stringify(manifest)), row])),
      };
    });
    arms[variant] = { manifest, attempts };
    totals[variant] = {
      attempts: 2,
      verified: 2,
      tokens: base ? 200 : 100,
      perVerified: base ? 100 : 50,
      correct: 2,
      citations: 2,
      format: 2,
      unsupported: 0,
      abstained: 0,
      timeouts: 0,
      elapsedMs: 2,
      calls: 2,
      tools: 0,
    };
  }
  return {
    ...arms,
    totals,
    expected: 2,
    wins: 0,
    ties: 2,
    losses: 0,
    regressions: [],
    improvements: [],
    savings: 50,
    interval: [30, 70],
    withoutLargest: 30,
    verdict: "ship",
  };
}

test("independent arithmetic, clustered interval, largest input and gate", () => {
  const report = recompute(fixture());
  assert.equal(report.savings, 50);
  for (const change of [
    (c) => (c.interval[0] = 50),
    (c) => (c.withoutLargest = 70),
    (c) => (c.verdict = "reject"),
    (c) => c.candidate.attempts.pop(),
    (c) => c.candidate.attempts.push(c.base.attempts[0]),
    (c) => (c.base.manifest.cases[0].source = "tampered"),
    (c) => c.candidate.attempts[0].usage.input++,
    (c) => (c.base.attempts[0].verified = false),
    (c) => (c.candidate.manifest.identity = hash("other")),
  ]) {
    const c = fixture();
    change(c);
    assert.throws(() => recompute(c));
  }
});

test("paired series binds both run IDs and the candidate digest", () => {
  for (const arm of ["base", "candidate"]) {
    for (const field of ["base", "candidate", "lock"]) {
      const c = fixture();
      c[arm].manifest.series[field] = "other";
      assert.throws(() => recompute(c), /other/);
    }
    const c = fixture();
    delete c[arm].manifest.series;
    assert.throws(() => recompute(c), /undefined/);
  }
});
test("approval requires held-out paired runs and distinguishes fixtures", () => {
  for (const [options, expected] of [
    [{ paired: false }, "inconclusive"],
    [{ paired: false, measurement: "fixture" }, "inconclusive"],
    [{ split: "dev" }, "inconclusive"],
    [{ split: "dev", paired: false }, "inconclusive"],
    [{ split: "dev", measurement: "fixture", paired: false }, "illustrative"],
    [{ measurement: "fixture" }, "illustrative"],
  ]) {
    const c = fixture(options);
    c.verdict = expected;
    assert.equal(recompute(c).verdict, expected);
  }
});
