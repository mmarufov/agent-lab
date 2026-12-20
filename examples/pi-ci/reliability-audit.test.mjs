import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { grade } from "./grade.mjs";
import { recompute } from "./recompute.mjs";

const hash = (value) => createHash("sha256").update(value).digest("hex");
const verifier = hash(readFileSync(new URL("./grade.mjs", import.meta.url)));
const quote = 'Error: got "line": "L0987"';
const labels = {
  outcome: "failed",
  facts: [{ name: "error", any: [[2, quote]] }],
};
const rubric = JSON.stringify(labels);
const ids = ["first", "second"];
const json = (line, text = quote) =>
  JSON.stringify(
    { outcome: "failed", evidence: [{ line, quote: text }] },
    null,
    2,
  );
const text = { v: json("L0002"), "!": json("L0001"), "-": "" };

function seal({ manifest, attempts }) {
  const { version, split, trials, measurement, objective, base, cases } =
    manifest;
  manifest.identity = hash(
    JSON.stringify({
      version,
      split,
      trials,
      measurement,
      objective,
      verifier,
      base,
      cases,
    }),
  );
  const digest = hash(JSON.stringify(manifest));
  for (const a of attempts) {
    delete a.evidence;
    a.evidence = hash(JSON.stringify([digest, a]));
  }
}

// Each group has identical counts, so the analytical intervals are points.
// v verifies, ! gets the fact right at a wrong line, - gives an empty response.
function fixture({
  base = "v!",
  candidate = "vv",
  raw = candidate,
  tokens = 100,
  ms = 100,
  split = "final",
  paired = true,
  measurement = "provider",
  verdict = "ship",
} = {}) {
  const cases = ids.map((id) => {
    const source = "L0001 " + id + "\nL0002 " + quote + "\n";
    return {
      id,
      group: id,
      source,
      sourceHash: hash(source),
      labelsHash: hash(rubric),
    };
  });
  const trials = base.length;
  const expected = trials * 2;
  const totals = {};
  const arms = {};
  for (const variant of ["base", "candidate"]) {
    const original = variant === "base";
    const answers = original ? base : candidate;
    const input = original ? 100 : tokens;
    const elapsedMs = original ? 100 : ms;
    const manifest = {
      version: 1,
      base: hash("base"),
      variant,
      id: variant,
      cases,
      trials,
      verifier,
      split,
      measurement,
      objective: "reliability",
      sourceHash: hash(variant),
      proposal: original ? null : { parent: hash("base"), hash: hash(variant) },
      ...(paired && {
        series: {
          base: "base",
          candidate: "candidate",
          lock: hash("candidate"),
        },
      }),
    };
    const attempts = cases.flatMap(({ source, id }) =>
      [...answers].map((code, i) => {
        const answer = text[code];
        const tools = [
          { name: "read", id: "t", error: false, result: source, sent: source },
        ];
        return {
          id: variant + id + i,
          caseId: id,
          trial: i + 1,
          status: "complete",
          calls: 2,
          answer,
          tools,
          elapsedMs,
          ...(measurement === "provider" && {
            events: [
              "assistant toolUse",
              "tool t",
              "assistant stop",
              "settled",
            ],
            providerAnswer: original ? answer : text[raw[i]],
          }),
          grade: grade({ source, labels, answer, tools }),
          verified: code === "v",
          usage:
            input === null
              ? null
              : {
                  input,
                  output: 0,
                  cacheRead: 0,
                  cacheWrite: 0,
                  totalTokens: input,
                },
        };
      }),
    );
    arms[variant] = { manifest, attempts };
    seal(arms[variant]);
    const verified =
      [...answers].filter((x) => x === "v").length * cases.length;
    const unsupported =
      [...answers].filter((x) => x === "!").length * cases.length;
    const total = input === null ? null : expected * input;
    totals[variant] = {
      attempts: expected,
      verified,
      correct: verified + unsupported,
      citations: verified,
      format: verified + unsupported,
      unsupported,
      abstained: 0,
      timeouts: 0,
      calls: 2 * expected,
      tools: expected,
      elapsedMs: elapsedMs * expected,
      tokens: total,
      perVerified: verified && total !== null ? total / verified : null,
    };
  }
  const x = totals.base.verified,
    y = totals.candidate.verified;
  const wins =
    [...base].filter((b, i) => b !== "v" && candidate[i] === "v").length * 2;
  const losses = wins - (y - x);
  const savings = x && y && tokens ? 100 - (x * tokens) / y : null;
  const points = ((y - x) * 100) / expected;
  return {
    ...arms,
    expected,
    totals,
    verdict,
    wins,
    losses,
    ties: expected - wins - losses,
    improvements: x < y ? ids : [],
    regressions: x > y ? ids : [],
    savings,
    interval: savings === null ? null : [savings, savings],
    withoutLargest: savings,
    reliability: {
      gain: x ? ((y - x) * 100) / x : null,
      interval: [points, points],
      tokenChange: tokens ? tokens - 100 : null,
      timeChange: ms ? ms - 100 : null,
    },
  };
}

test("a 20% reliability gain with 10% added time and tokens can pass even with small savings", () => {
  const opts = { base: "vvvvv!", candidate: "vvvvvv", tokens: 110, ms: 110 };
  const report = recompute(fixture(opts));
  assert.equal(report.verdict, "ship");
  assert.ok(report.savings < 10);
  assert.deepEqual(report.reliability, {
    gain: 20,
    interval: [100 / 6, 100 / 6],
    tokenChange: 10,
    timeChange: 10,
  });
  for (const change of [
    (c) => c.reliability.gain++,
    (c) => c.reliability.interval[0]++,
    (c) => c.reliability.tokenChange++,
    (c) => c.reliability.timeChange++,
    (c) => c.savings++,
    (c) => c.interval[1]++,
    (c) => delete c.candidate.manifest.objective,
    (c) =>
      (c.base.manifest.identity = c.candidate.manifest.identity =
        hash("stale")),
    (c) => (c.verdict = "reject"),
    (c) => (c.pairs = []),
  ]) {
    const c = fixture(opts);
    change(c);
    assert.throws(() => recompute(c));
  }
});

test("positive totals, cost, paired quality, coverage and release guards constrain approval", () => {
  for (const [options, verdict] of [
    [{ tokens: 111 }, "trade-off"],
    [{ ms: 111 }, "trade-off"],
    [{ tokens: 0 }, "inconclusive"],
    [{ tokens: null }, "inconclusive"],
    [{ ms: 0 }, "inconclusive"],
    [{ base: "!!" }, "inconclusive"],
    [{ base: "vvvvvv!", candidate: "vvvvvvv" }, "reject"],
    [{ base: "v--", candidate: "-vv" }, "trade-off"],
    [{ base: "v!!", candidate: "vv-" }, "trade-off"],
    [{ base: "v!-", candidate: "v!v" }, "trade-off"],
    [{ base: "v!!-", candidate: "vvv!" }, "trade-off"],
    [{ base: "vv", candidate: "v!" }, "reject"],
    [{ paired: false }, "inconclusive"],
    [{ split: "dev" }, "inconclusive"],
    [{ measurement: "fixture" }, "illustrative"],
    [{ measurement: "instrumented" }, "inconclusive"],
  ]) {
    assert.equal(recompute(fixture({ ...options, verdict })).verdict, verdict);
  }
  const c = fixture({ verdict: "inconclusive" });
  c.base.manifest.cases[1].group = "first";
  seal(c.base);
  seal(c.candidate);
  c.interval = c.reliability.interval = null;
  assert.equal(recompute(c).verdict, "inconclusive");
});

test("a timeout blocks the reliability estimate even if other pairs improved", () => {
  const c = fixture({ verdict: "inconclusive" });
  Object.assign(c.candidate.attempts[1], {
    status: "timeout",
    answer: "",
    grade: null,
    verified: false,
  });
  delete c.candidate.attempts[1].providerAnswer;
  seal(c.candidate);
  Object.assign(c.totals.candidate, {
    verified: 3,
    correct: 3,
    citations: 3,
    format: 3,
    timeouts: 1,
    perVerified: 400 / 3,
  });
  c.wins--;
  c.improvements = ["second"];
  c.savings = c.interval = c.withoutLargest = null;
  c.reliability = {
    gain: null,
    interval: null,
    tokenChange: null,
    timeChange: null,
  };
  assert.equal(recompute(c).unknown, 1);
});

function privateRubrics(t) {
  const root = mkdtempSync(join(tmpdir(), "pi-audit-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "dev"));
  for (const id of ids) writeFileSync(join(root, "dev", id + ".json"), rubric);
  return root;
}

test("private replay isolates hook effects on the exact same candidate responses", (t) => {
  const root = privateRubrics(t);
  const c = fixture({ split: "dev", raw: "!!", verdict: "inconclusive" });
  const publicAudit = recompute(c).hookAudit;
  assert.equal(publicAudit.wins, null);
  assert.equal(publicAudit.before, null);
  assert.equal(publicAudit.changedCitations, 4);
  const { hookAudit: audit, wins } = recompute(c, root);
  assert.equal(wins, 2);
  assert.equal(audit.before.verified, 0);
  assert.equal(audit.after.verified, 4);
  assert.equal(audit.wins, 4);
  assert.equal(audit.ties, 0);
  assert.equal(audit.losses, 0);
  assert.equal(audit.unsupportedChange, -4);
  assert.deepEqual(audit.interval, [100, 100]);
  assert.deepEqual(audit.changedCases, ids);
  assert.equal(audit.changedAttempts, 4);
  assert.deepEqual(audit.changes[0], {
    id: "candidatefirst0",
    caseId: "first",
    trial: 1,
    entry: 1,
    from: "L0001",
    to: "L0002",
    toolId: "t",
  });
});

function savedError(base = "v!") {
  const c = fixture({ split: "dev", base, raw: "v!", verdict: "inconclusive" });
  Object.assign(c.candidate.attempts[1], {
    status: "error",
    error: "synthetic grader error",
    grade: null,
    verified: false,
  });
  seal(c.candidate);
  Object.assign(c.totals.candidate, {
    verified: 3,
    correct: 3,
    citations: 3,
    format: 3,
    perVerified: 400 / 3,
  });
  if (base === "v!") {
    c.wins--;
    c.improvements = ["second"];
  } else c.ties--;
  c.savings = c.interval = c.withoutLargest = null;
  c.reliability = {
    gain: null,
    interval: null,
    tokenChange: null,
    timeChange: null,
  };
  return c;
}

test("a diagnostic can regrade every saved answer without amending the original evidence or verdict", (t) => {
  const root = privateRubrics(t);
  const c = savedError();
  const original = structuredClone(c);
  assert.equal(recompute(c).savedTraceAudit, undefined);
  const report = recompute(c, root);
  assert.deepEqual(c, original);
  assert.equal(report.verdict, "inconclusive");
  assert.equal(report.unknown, 1);
  assert.equal(report.wins, 1);
  assert.deepEqual(report.totals, original.totals);
  assert.deepEqual(report.reliability, original.reliability);
  assert.equal(report.hookAudit.changedCitations, 1);
  const audit = report.savedTraceAudit;
  assert.ok(!("verdict" in audit));
  assert.deepEqual(audit.errors, [
    {
      arm: "candidate",
      id: "candidatefirst1",
      caseId: "first",
      trial: 2,
      status: "error",
      error: "synthetic grader error",
    },
  ]);
  assert.deepEqual(audit.totals, fixture().totals);
  assert.deepEqual(
    [audit.wins, audit.ties, audit.losses, audit.unknown],
    [2, 2, 0, 0],
  );
  assert.deepEqual(audit.improvements, ids);
  assert.deepEqual(audit.reliability, {
    gain: 100,
    interval: [50, 50],
    tokenChange: 0,
    timeChange: 0,
  });
  assert.equal(audit.hookAudit.before.verified, 2);
  assert.equal(audit.hookAudit.after.verified, 4);
  assert.equal(audit.hookAudit.wins, 2);
  assert.equal(audit.hookAudit.unsupportedChange, -2);
  assert.deepEqual(audit.hookAudit.interval, [50, 50]);
  assert.deepEqual(audit.hookAudit.changedCases, ids);
  assert.equal(audit.hookAudit.changes[0].id, "candidatefirst1");
  const complete = fixture({ split: "dev", verdict: "inconclusive" });
  assert.equal(recompute(complete, root).savedTraceAudit, undefined);
});

test("an unchanged unverified token limit can expose a regression in the saved diagnostic", (t) => {
  const c = savedError("vv");
  const a = c.candidate.attempts[1];
  a.answer = a.providerAnswer;
  a.events[2] = "assistant length";
  seal(c.candidate);
  const audit = recompute(c, privateRubrics(t)).savedTraceAudit;
  assert.equal(audit.losses, 1);
  assert.deepEqual(audit.unsupported, ["first/2"]);
  assert.deepEqual(audit.regressions, ["first"]);
  assert.equal(audit.reliability.gain, -25);
  assert.deepEqual(audit.reliability.interval, [-50, 0]);
});

test("saved replay checks original grep exposure and cannot override completed grades", (t) => {
  const root = privateRubrics(t);
  const c = savedError();
  const a = c.candidate.attempts[1];
  a.providerAnswer = a.answer;
  const tool = a.tools[0];
  tool.name = "grep";
  tool.result = tool.sent = "ci.log:2: " + tool.result.split("\n")[1];
  seal(c.candidate);
  assert.equal(recompute(c, root).savedTraceAudit.totals.candidate.verified, 4);
  tool.sent = tool.sent.replace(":2:", ":3:");
  seal(c.candidate);
  assert.equal(recompute(c, root).savedTraceAudit, null);
  c.base.attempts[0].grade.checks[0].detail = "tampered";
  seal(c.base);
  assert.throws(() => recompute(c, root), /tampered/);
});

test("saved replay is all or nothing across both arms, including paired errors", (t) => {
  const root = privateRubrics(t);
  const c = savedError();
  const b = c.base.attempts[1];
  Object.assign(b, { status: "error", error: "second error", grade: null });
  Object.assign(c.totals.base, { correct: 3, format: 3, unsupported: 1 });
  seal(c.base);
  const audit = recompute(c, root).savedTraceAudit;
  assert.deepEqual(
    audit.errors.map((item) => item.arm),
    ["base", "candidate"],
  );
  assert.deepEqual(audit.totals, fixture().totals);
  b.providerAnswer = text.v;
  seal(c.base);
  assert.equal(recompute(c, root).savedTraceAudit, null);

  for (const change of [
    (a) => (a.status = "interrupted"),
    (a, c) => {
      a.status = "timeout";
      c.totals.candidate.timeouts++;
    },
    (a) => delete a.providerAnswer,
    (a) => (a.events[2] = "assistant length"),
    (a) => a.events.pop(),
    (a) => (a.events[1] = "tool ghost"),
    (a) => (a.tools[0].sent = null),
    (a) => (a.tools[0].sent = "partial"),
    (a) => (a.tools[0].result = "partial"),
    (a) => (a.answer = a.answer.replace("failed", "healthy")),
    (a, c) => {
      a.usage = null;
      c.totals.candidate.tokens = c.totals.candidate.perVerified = null;
    },
    (a, c) => {
      c.candidate.attempts.splice(1, 1);
      Object.assign(c.totals.candidate, {
        attempts: 3,
        tools: 3,
        calls: 6,
        elapsedMs: 300,
        tokens: 300,
        perVerified: 100,
      });
    },
  ]) {
    const broken = savedError();
    change(broken.candidate.attempts[1], broken);
    seal(broken.candidate);
    const report = recompute(broken, root);
    assert.equal(report.savedTraceAudit, null);
    assert.equal(report.verdict, "inconclusive");
    assert.equal(report.unknown, 1);
  }
});

test("Pi replay binds ordered tool IDs, calls, final response and settlement on both arms", () => {
  for (const arm of ["base", "candidate"]) {
    for (const [change, expected] of [
      [(a) => delete a.events, /Missing Pi events/],
      [(a) => a.calls++, /call count/],
      [(a) => a.events.pop(), /event sequence/],
      [(a) => a.events.push("settled"), /event sequence/],
      [(a) => (a.events[3] = "aborted"), /did not settle/],
      [(a) => (a.events[2] = "assistant error"), /final response/],
      [(a) => (a.events[2] = "assistant length"), /Token-limited/],
      [
        (a) => a.events.splice(1, 0, "assistant toolUse"),
        /Missing tool result/,
      ],
      [(a) => a.events.splice(2, 0, "assistant stop"), /event sequence/],
      [(a) => (a.events[0] = "tool t"), /Unmatched tool result/],
      [(a) => (a.events[1] = "tool ghost"), /Tool event mismatch/],
      [(a) => (a.tools[0].sent = null), /never sent/],
      [(a) => (a.tools[0].error = true), /failed or unknown tool/],
      [(a) => (a.grade.refs[0].toolId = "ghost"), /unknown tool/],
      [(a) => a.grade.refs.pop(), /Missing citation references/],
      [
        (a) => {
          a.tools.push({ ...a.tools[0] });
          a.events.splice(2, 0, "tool t");
        },
        /repeated tool ID/,
      ],
    ]) {
      const c = fixture();
      change(c[arm].attempts[0]);
      seal(c[arm]);
      assert.throws(() => recompute(c), expected);
    }
  }
});

test("multi-tool rounds and an unverified unmodified token limit remain valid", () => {
  const c = fixture({ raw: "v!" });
  const a = c.candidate.attempts[1];
  a.tools.push({ ...a.tools[0], id: "u" }, { ...a.tools[0], id: "v" });
  a.events.splice(2, 0, "tool u", "assistant toolUse", "tool v");
  a.calls++;
  c.totals.candidate.calls++;
  c.totals.candidate.tools += 2;
  c.base.attempts[1].events[2] = "assistant length";
  seal(c.base);
  seal(c.candidate);
  assert.equal(recompute(c).verdict, "ship");
  a.events[2] = "tool v";
  a.events[4] = "tool u";
  seal(c.candidate);
  assert.throws(() => recompute(c), /Tool event mismatch/);
});

test("even an unverified citation edit requires a clean stop", () => {
  const c = fixture({ candidate: "v!", verdict: "reject" });
  const a = c.candidate.attempts[1];
  a.events[2] = "assistant length";
  a.providerAnswer = json("L0001", "Error");
  a.answer = json("L0002", "Error");
  a.grade = grade({
    source: a.tools[0].result,
    labels,
    answer: a.answer,
    tools: a.tools,
  });
  c.totals.candidate.correct--;
  seal(c.candidate);
  assert.throws(() => recompute(c), /clean stop/);
  a.events[2] = "assistant stop";
  seal(c.candidate);
  assert.equal(recompute(c).hookAudit.changedCitations, 1);
});

test("line-only corrections preserve fences, spacing, embedded JSON, and all evidence", () => {
  const c = fixture({ raw: "v!" });
  const a = c.candidate.attempts[1];
  const fenced = (lines) =>
    "```json\n" +
    JSON.stringify(
      {
        outcome: "failed",
        evidence: lines.map((line) => ({ quote, line })),
      },
      null,
      4,
    ) +
    "\n```";
  a.providerAnswer = fenced(["L00002", "L0101", "L0002"]);
  a.answer = fenced(["L0002", "L0002", "L0002"]);
  seal(c.candidate);
  const report = recompute(c).hookAudit;
  assert.equal(report.changedAttempts, 2);
  assert.equal(report.changedCitations, 3);
  for (const invalid of [
    fenced(["L0002", "L0002"]),
    fenced(["L0002", "L0002", "L0002", "L0002"]),
    a.answer.slice(8, -4),
    a.answer.replace("failed", "healthy"),
    a.answer.replace("Error", "error"),
    a.answer.replace("    ", " "),
    a.answer.replace("{", '{"outcome":"failed",'),
    a.answer.replace("{", '{"extra":"injected",'),
    a.answer.replace('"line": "L0002"', '"line": "L0003"'),
  ]) {
    a.answer = invalid;
    seal(c.candidate);
    assert.throws(() => recompute(c));
  }
});

test("raw-answer drift, duplicates in unseen rows and incomplete tool delivery fail after resealing", () => {
  for (const change of [
    (a) => delete a.providerAnswer,
    (a, b) => delete b.providerAnswer,
    (a, b) => (b.providerAnswer = text["!"]),
    (a) => (a.providerAnswer = a.answer + "\n"),
    (a) =>
      (a.providerAnswer = a.providerAnswer.replace(
        "{",
        '{"outcome":"failed",',
      )),
    (a) => (a.tools[0].error = true),
    (a) => (a.tools[0].name = "grep"),
    (a) => (a.tools[0].sent = null),
    (a) => (a.tools[0].result = a.tools[0].result.split("\n")[1]),
    (a) => (a.tools[0].sent = a.tools[0].sent.split("\n")[1]),
    (a) => {
      a.tools.push({ ...a.tools[0], id: "other", sent: "" });
      a.tools[0].result = "";
    },
    (a) => {
      a.providerAnswer = json("L0001", "Err");
      a.answer = json("L0002", "Err");
    },
    (a, _, task) => {
      task.source += "L0003 " + quote + "\n";
      task.sourceHash = hash(task.source);
      a.tools[0].result = a.tools[0].sent = task.source;
    },
  ]) {
    const c = fixture({ raw: "v!" });
    change(
      c.candidate.attempts[1],
      c.base.attempts[0],
      c.base.manifest.cases[0],
    );
    seal(c.base);
    seal(c.candidate);
    assert.throws(() => recompute(c));
  }
});

test("unequal groups are sampled as units, not as independent cases or trials", () => {
  const c = fixture({ raw: "v!" });
  const cases = c.base.manifest.cases;
  const source = "L0001 longest case\nL0002 " + quote + "\n";
  cases[1].group = "first";
  cases.push({
    id: "third",
    group: "other",
    source,
    sourceHash: hash(source),
    labelsHash: hash(rubric),
  });
  // First group improves by 1 of 4. Second group improves by 1 of 2.
  const unchanged = c.candidate.attempts[3];
  unchanged.answer = unchanged.providerAnswer;
  unchanged.verified = false;
  unchanged.grade = c.base.attempts[3].grade;
  for (const arm of ["base", "candidate"]) {
    const { attempts } = c[arm];
    for (const a of attempts.slice(0, 2)) {
      attempts.push({
        ...a,
        caseId: "third",
        id: arm + "third" + a.trial,
        tools: [{ ...a.tools[0], result: source, sent: source }],
      });
    }
    seal(c[arm]);
    const verified = arm === "base" ? 3 : 5;
    Object.assign(c.totals[arm], {
      attempts: 6,
      verified,
      citations: verified,
      correct: 6,
      format: 6,
      unsupported: 6 - verified,
      tokens: 600,
      perVerified: 600 / verified,
      calls: 12,
      tools: 6,
      elapsedMs: 600,
    });
  }
  Object.assign(c, {
    expected: 6,
    improvements: ["first", "third"],
    ties: 4,
    savings: 40,
    interval: [100 / 3, 50],
    withoutLargest: 100 / 3,
    reliability: {
      gain: 200 / 3,
      interval: [25, 50],
      tokenChange: 0,
      timeChange: 0,
    },
  });
  assert.deepEqual(recompute(c).reliability.interval, [25, 50]);
});
