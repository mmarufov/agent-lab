// Independent, offline cross-check. Does not import the runner or execute bundle code.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { verifyRelease } from "./release.mjs";
import { grade } from "./grade.mjs";

const hash = (x) => createHash("sha256").update(x).digest("hex");
const read = (file) => readFileSync(file, "utf8");
function same(x, y) {
  if (typeof x === "number" && typeof y === "number")
    assert.ok(Math.abs(x - y) < 1e-8, "Mismatch " + x + " vs " + y);
  else assert.deepEqual(x, y);
}

const isVerified = (a) =>
  Boolean(a.grade?.correct && a.grade?.citations && !a.grade?.unsupported);

function summarize(rows) {
  const tally = (field) => rows.filter((a) => a.grade?.[field] === true).length;
  const verified = rows.filter(isVerified).length;
  const sum = (fn) => rows.map(fn).reduce((x, y) => x + y, 0);
  const tokens =
    rows.length && rows.every((a) => a.usage)
      ? sum(
          (a) =>
            a.usage.input +
            a.usage.output +
            a.usage.cacheWrite +
            a.usage.cacheRead,
        )
      : null;
  return {
    attempts: rows.length,
    verified,
    tokens,
    perVerified: verified && tokens !== null ? tokens / verified : null,
    correct: tally("correct"),
    citations: tally("citations"),
    format: tally("format"),
    unsupported: tally("unsupported"),
    abstained: tally("abstained"),
    timeouts: rows.filter((a) => a.status === "timeout").length,
    elapsedMs: sum((a) => a.elapsedMs),
    calls: sum((a) => a.calls),
    tools: sum((a) => a.tools.length),
  };
}

function estimate(tasks) {
  let a = 0,
    b = 0,
    x = 0,
    y = 0;
  for (const { base, candidate } of tasks) {
    if (base.tokens === null || candidate.tokens === null) return null;
    a += base.tokens;
    b += candidate.tokens;
    x += base.verified;
    y += candidate.verified;
  }
  return Math.min(a, b, x, y) > 0 ? (1 - b / y / (a / x)) * 100 : null;
}

function interval(tasks, statistic = estimate) {
  const blocks = Object.values(
    Object.groupBy(tasks, (t) => "group-" + t.group),
  );
  if (blocks.length < 2) return null;
  let seed = 4403n;
  const draws = [];
  for (let draw = 0; draw < 2000; draw++) {
    const sample = [];
    for (let j = 0; j < blocks.length; j++) {
      seed = (1664525n * seed + 1013904223n) % 4294967296n;
      sample.push(
        ...blocks[Number((seed * BigInt(blocks.length)) / 4294967296n)],
      );
    }
    const value = statistic(sample);
    if (value !== null) draws.push(value);
  }
  if (draws.length < 1950) return null;
  draws.sort((a, b) => a - b);
  return [
    draws[Math.floor(draws.length / 40)],
    draws[Math.floor((draws.length * 39) / 40)],
  ];
}

// Resample whole groups, keeping each task's repeated paired trials together.
// Absolute points stay defined even for a draw with no verified baseline rows.
function verifiedPoints(tasks) {
  let extra = 0,
    count = 0;
  for (const { base, candidate } of tasks) {
    extra += candidate.verified - base.verified;
    count += base.attempts;
  }
  return (extra * 100) / count;
}

function reliabilityStats(tasks, { base, candidate }, unknown) {
  const change = (a, b) => (a > 0 && b > 0 ? ((b - a) * 100) / a : null);
  return {
    gain:
      !unknown && base.verified
        ? ((candidate.verified - base.verified) * 100) / base.verified
        : null,
    interval: unknown ? null : interval(tasks, verifiedPoints),
    tokenChange: unknown ? null : change(base.tokens, candidate.tokens),
    timeChange: unknown ? null : change(base.elapsedMs, candidate.elapsedMs),
  };
}

function approval(m) {
  if (m.split === "final" && !m.series) return "inconclusive";
  if (m.measurement === "fixture") return "illustrative";
  return m.measurement === "provider" && m.split === "final"
    ? "ship"
    : "inconclusive";
}

function reliabilityVerdict(m, stats, { base, candidate }, harm) {
  if (
    harm ||
    candidate.correct < base.correct ||
    (candidate.unsupported > 0 && candidate.unsupported >= base.unsupported)
  )
    return candidate.verified > base.verified ? "trade-off" : "reject";
  if (stats.gain === null) return "inconclusive";
  if (stats.gain < 20) return "reject";
  if (stats.tokenChange > 10 || stats.timeChange > 10) return "trade-off";
  if (
    stats.tokenChange === null ||
    stats.timeChange === null ||
    !(stats.interval?.[0] > 0)
  )
    return "inconclusive";
  return approval(m);
}

// A malformed answer may be scored as a failure. It may never be rewritten.
function parseChanged(text) {
  const fence = /^\x60{3}(?:json)?\s*\n([\s\S]+)\n\x60{3}$/i.exec(text.trim());
  const json = fence?.[1] ?? text;
  const value = JSON.parse(json);
  assert.deepEqual(Object.keys(value).sort(), ["evidence", "outcome"]);
  assert.ok(["failed", "healthy", "insufficient"].includes(value.outcome));
  assert.ok(Array.isArray(value.evidence) && value.evidence.length > 0);
  // Count JSON fields outside strings, as JSON.parse discards duplicate keys.
  const fields = json.replace(/"(?:[^"\\]|\\.)*"/gs, "").split(":").length - 1;
  assert.equal(fields, 2 + value.evidence.length * 2);
  for (const entry of value.evidence) {
    assert.deepEqual(Object.keys(entry).sort(), ["line", "quote"]);
    assert.match(entry.line, /^L\d{4,}$/);
    assert.equal(typeof entry.quote, "string");
    assert.ok(entry.quote.trim() && !/[\r\n]/.test(entry.quote));
    const length = [...entry.quote].length;
    assert.ok(length >= 4 && length <= 320, "Invalid quote length");
  }
  return value;
}

// Pi emits zero or more tool rounds, then one terminal assistant response.
// Consume every event and tool exactly once, in the order Pi recorded them.
function checkProviderEvents(a) {
  const { events, tools, grade } = a;
  assert.ok(Array.isArray(events), "Missing Pi events");
  const byId = new Map();
  let cursor = 0,
    used = 0,
    calls = 1;
  while (events[cursor] === "assistant toolUse") {
    cursor++;
    calls++;
    const start = used;
    while (
      typeof events[cursor] === "string" &&
      events[cursor].startsWith("tool ")
    ) {
      const tool = tools[used++];
      assert.ok(
        typeof tool?.id === "string" && tool.id.trim() && !byId.has(tool.id),
        "Missing or repeated tool ID",
      );
      assert.equal(events[cursor++], "tool " + tool.id, "Tool event mismatch");
      assert.equal(typeof tool.result, "string", "Missing tool output");
      assert.equal(typeof tool.sent, "string", "Tool result was never sent");
      byId.set(tool.id, tool);
    }
    assert.ok(used > start, "Missing tool result");
  }
  assert.equal(used, tools.length, "Unmatched tool result");
  assert.equal(calls, a.calls, "Provider call count mismatch");
  assert.equal(events.length, cursor + 2, "Unexpected Pi event sequence");
  assert.equal(events[cursor + 1], "settled", "Pi did not settle");
  if (events[cursor] === "assistant length") {
    assert.ok(!a.verified, "Token-limited response cannot verify");
    assert.ok(
      a.answer === a.providerAnswer,
      "Only a clean stop permits an edit",
    );
  } else
    assert.equal(events[cursor], "assistant stop", "Missing final response");
  assert.ok(
    !grade.citations || grade.refs.length,
    "Missing citation references",
  );
  for (const ref of grade.refs)
    assert.ok(
      byId.get(ref.toolId)?.error === false,
      "Citation references a failed or unknown tool",
    );
}

function citationChanges(
  { providerAnswer, answer, tools, caseId, trial, id },
  source,
) {
  if (providerAnswer === answer) return [];
  const raw = parseChanged(providerAnswer),
    delivered = parseChanged(answer);
  const tool = tools.find(
    (t) =>
      t.name === "read" &&
      t.error === false &&
      t.result === source &&
      t.sent === source,
  );
  assert.ok(tool, "No successful read returned and sent the complete source");
  const rows = source.replace(/\n$/, "").split("\n");
  const bodies = rows.map((row, i) => {
    const marker = "L" + String(i + 1).padStart(4, "0") + " ";
    assert.ok(row.startsWith(marker), "Bad line numbering");
    return row.slice(marker.length);
  });
  assert.equal(raw.evidence.length, delivered.evidence.length);
  const changes = [];
  for (const [i, { line: from, quote }] of raw.evidence.entries()) {
    const to = delivered.evidence[i].line;
    if (from === to) continue;
    const index = bodies.findIndex((body) => body.includes(quote));
    assert.ok(
      index !== -1 &&
        index === bodies.findLastIndex((body) => body.includes(quote)),
      "Quote must identify exactly one source line",
    );
    const row = rows[index];
    assert.ok(row.startsWith(to + " "), "Wrong replacement line");
    changes.push({
      caseId,
      trial,
      id,
      entry: i + 1,
      from,
      to,
      toolId: tool.id,
    });
  }
  // Consume complete JSON string pairs so even quoted JSON inside a diagnostic
  // cannot be replaced. Preserve fences, escapes, whitespace and field order.
  let index = 0;
  const expected = providerAnswer.replace(
    /("(?:[^"\\]|\\.)*")(\s*:\s*)"(?:[^"\\]|\\.)*"/gs,
    (pair, key, colon) => {
      if (JSON.parse(key) !== "line") return pair;
      const line = delivered.evidence[index].line;
      return raw.evidence[index++].line === line
        ? pair
        : key + colon + JSON.stringify(line);
    },
  );
  assert.ok(
    changes.length && expected === answer,
    "Only evidence line identifiers may change",
  );
  return changes;
}

function hookAudit(manifest, completed, raw, changes, regraded) {
  const after = summarize(completed);
  const before = regraded ? summarize(raw) : null;
  const caveats = [
    "Both totals use the same candidate responses and recorded time and tokens, including hook execution.",
    "The paired group bootstrap interval is exploratory and uses percentage points.",
  ];
  if (!regraded)
    caveats.push(
      "Private rubrics absent. Raw scores and paired impact are unknown.",
    );
  let wins = 0,
    losses = 0,
    ci = null;
  if (regraded) {
    same(before.attempts, after.attempts);
    for (const [i, a] of completed.entries()) {
      const verified = isVerified(raw[i]);
      if (verified && !a.verified) losses++;
      if (!verified && a.verified) wins++;
    }
    if (completed.length === manifest.cases.length * manifest.trials) {
      const beforeByCase = Map.groupBy(raw, (a) => a.caseId);
      const afterByCase = Map.groupBy(completed, (a) => a.caseId);
      const tasks = manifest.cases.map(({ id, group }) => ({
        group,
        base: summarize(beforeByCase.get(id)),
        candidate: summarize(afterByCase.get(id)),
      }));
      ci = interval(tasks, verifiedPoints);
    } else caveats.push("Candidate coverage incomplete. Interval omitted.");
  }
  return {
    before,
    after,
    wins: regraded ? wins : null,
    ties: regraded ? completed.length - wins - losses : null,
    losses: regraded ? losses : null,
    interval: ci,
    unsupportedChange: regraded ? after.unsupported - before.unsupported : null,
    changedCitations: changes.length,
    changedCases: [...new Set(changes.map((change) => change.caseId))],
    changedAttempts: new Set(changes.map((change) => change.id)).size,
    changes,
    caveats,
  };
}

function graderInput(privateRoot, m, task, a) {
  assert.ok(
    /^[a-zA-Z0-9_-]+$/.test(m.split) && /^[a-zA-Z0-9_-]+$/.test(a.caseId),
  );
  same(m.verifier, hash(readFileSync(new URL("./grade.mjs", import.meta.url))));
  const file = read(join(privateRoot, m.split, a.caseId + ".json"));
  same(hash(file), task.labelsHash);
  return {
    answer: a.answer,
    tools: a.tools,
    source: task.source,
    labels: JSON.parse(file),
  };
}

function pairedResults(m, attempts, eligible, pairs) {
  let wins = 0,
    losses = 0,
    ties = 0,
    unknown = 0;
  const unsupported = [],
    regressions = [],
    improvements = [];
  if (pairs) same(pairs.length, m.cases.length * m.trials);
  const tasks = m.cases.map(({ id, source, sourceHash, group }, index) => {
    same(hash(source), sourceHash);
    const before = [],
      after = [];
    let valid = true;
    for (let i = 1; i <= m.trials; i++) {
      const a = attempts.get("base/" + id + "/" + i),
        b = attempts.get("candidate/" + id + "/" + i);
      if (pairs)
        same(pairs[index * m.trials + i - 1], {
          caseId: id,
          trial: i,
          base: a ?? null,
          candidate: b ?? null,
        });
      if (a) before.push(a);
      if (b) after.push(b);
      if (![a, b].every(eligible)) {
        unknown++;
        valid = false;
        continue;
      }
      if (!a.grade?.unsupported && b.grade?.unsupported)
        unsupported.push(id + "/" + i);
      if (a.verified === b.verified) ties++;
      else if (b.verified) wins++;
      else losses++;
    }
    const base = summarize(before),
      candidate = summarize(after);
    if (valid && base.verified > candidate.verified) regressions.push(id);
    if (valid && base.verified < candidate.verified) improvements.push(id);
    return { id, group, bytes: Buffer.byteLength(source), base, candidate };
  });
  return {
    wins,
    losses,
    ties,
    unknown,
    unsupported,
    regressions,
    improvements,
    tasks,
  };
}

// The original runner also checks each accepted reference against the full
// returned and delivered line. A grep prefix must carry the same line number.
function checkExposure(a, source) {
  const lines = source.split("\n");
  for (const { line, toolId, quote } of a.grade.refs) {
    const tool = a.tools.find((t) => t.id === toolId);
    const row = lines[line - 1];
    const marker = "L" + String(line).padStart(4, "0") + " ";
    assert.ok(
      row.startsWith(marker) && row.slice(marker.length).includes(quote),
    );
    const prefix = new RegExp("^[^\\s:]+([:-])" + line + "\\1 $");
    for (const text of [tool.result, tool.sent])
      assert.ok(
        text
          .split(/\r?\n/)
          .some(
            (s) =>
              s === row ||
              (tool.name === "grep" &&
                s.endsWith(row) &&
                prefix.test(s.slice(0, -row.length))),
          ),
      );
  }
}

// This diagnostic uses the entire planned sample or nothing. The stored
// statuses and evidence remain intact, including the original collection errors.
function savedTraceAudit(c, privateRoot, byId) {
  const m = c.base.manifest;
  const scores = new Map(),
    totals = {},
    errors = [],
    drafts = [],
    changes = [];
  for (const arm of ["base", "candidate"]) {
    if (c[arm].attempts.length !== c.expected) return null;
    const rows = [];
    for (const a of c[arm].attempts) {
      const { status, id, trial, caseId, error } = a;
      if (!a.usage || !["complete", "error"].includes(status)) return null;
      const task = byId.get(caseId);
      // An incomplete trace invalidates the entire diagnostic. Primary records
      // have already passed their independent checks outside this block.
      try {
        const input = graderInput(privateRoot, m, task, a);
        const evaluate = (answer) => {
          assert.equal(typeof answer, "string");
          const scored = { ...a, answer, grade: grade({ ...input, answer }) };
          scored.verified = isVerified(scored);
          checkProviderEvents(scored);
          checkExposure(scored, task.source);
          return scored;
        };
        const delivered = evaluate(a.answer);
        const draft = evaluate(a.providerAnswer);
        if (status === "complete") same(delivered.grade, a.grade);
        else errors.push({ arm, id, caseId, trial, status, error });
        if (arm === "base") same(a.providerAnswer, a.answer);
        else {
          drafts.push(draft);
          changes.push(...citationChanges(a, task.source));
        }
        scores.set([arm, caseId, trial].join("/"), delivered);
        rows.push(delivered);
      } catch {
        return null;
      }
    }
    totals[arm] = summarize(rows);
  }
  const paired = pairedResults(m, scores, (a) => Boolean(a?.grade));
  if (paired.unknown || !errors.length) return null;
  const delivered = drafts.map((a) =>
    scores.get(["candidate", a.caseId, a.trial].join("/")),
  );
  return {
    errors,
    totals,
    ...paired,
    reliability: reliabilityStats(paired.tasks, totals, 0),
    hookAudit: hookAudit(m, delivered, drafts, changes, true),
    caveats: [
      "Diagnostic regrade of all saved responses. The primary comparison remains inconclusive.",
      "Recorded time includes error handling. The exported errors alone do not establish their cause.",
    ],
  };
}

export function recompute(c, privateRoot) {
  const m = c.base.manifest,
    n = c.candidate.manifest;
  const reliability = m.objective === "reliability";
  const audit = reliability && m.measurement === "provider";
  const raw = [],
    changes = [];
  if (!reliability) {
    same(m.objective, undefined);
    same(c.reliability, undefined);
  }
  same(m.variant, "base");
  same(n.variant, "candidate");
  same(m.identity, n.identity);
  assert.notEqual(m.id, n.id);
  same(n.proposal.parent, m.sourceHash);
  same(n.proposal.hash, n.sourceHash);
  assert.notEqual(m.sourceHash, n.sourceHash);
  if (m.series !== undefined || n.series !== undefined) {
    assert.match(n.sourceHash, /^[a-f0-9]{64}$/);
    const expected = { base: m.id, candidate: n.id, lock: n.sourceHash };
    same(m.series, expected);
    same(n.series, expected);
  }
  if (m.split === "final" && privateRoot)
    verifyRelease(privateRoot, { candidate: n.sourceHash, manifest: m });
  const workload = [
    "version",
    "split",
    "task",
    "trials",
    "timeoutMs",
    "seed",
    "measurement",
    "objective",
    "runtime",
    "verifier",
    "adapter",
    "base",
    "cases",
  ];
  for (const field of workload) same(m[field], n[field]);
  if (reliability && m.version === 1) {
    const identity = Object.fromEntries(workload.map((key) => [key, m[key]]));
    same(hash(JSON.stringify(identity)), m.identity);
    same(m.base, m.sourceHash);
  }
  const byId = new Map(m.cases.map((t) => [t.id, t]));
  same(byId.size, m.cases.length);
  same(new Set(m.cases.map((t) => hash(t.source))).size, m.cases.length);
  same(c.expected, m.trials * m.cases.length);
  const allIds = new Set();
  const totals = {};
  const attempts = new Map();
  for (const arm of ["base", "candidate"]) {
    const rows = c[arm].attempts;
    const digest = hash(JSON.stringify(c[arm].manifest));
    for (const a of rows) {
      const key = [arm, a.caseId, a.trial].join("/");
      assert.ok(!allIds.has(a.id) && !attempts.has(key));
      allIds.add(a.id);
      attempts.set(key, a);
      const task = byId.get(a.caseId);
      assert.ok(
        task &&
          Number.isSafeInteger(a.trial) &&
          a.trial >= 1 &&
          a.trial <= m.trials,
      );
      const { evidence, ...record } = a;
      same(hash(JSON.stringify([digest, record])), evidence);
      if (reliability) {
        for (const value of [a.elapsedMs, ...Object.values(a.usage ?? {})])
          assert.ok(
            Number.isSafeInteger(value) && value >= 0,
            "Invalid measurement",
          );
        if (!audit) same(a.providerAnswer, undefined);
      }
      if (a.usage) same(summarize([a]).tokens, a.usage.totalTokens);
      same(a.verified, isVerified(a));
      same(a.status === "complete", Boolean(a.grade));
      if (audit && a.grade) {
        assert.equal(
          typeof a.providerAnswer,
          "string",
          "Missing providerAnswer",
        );
        assert.equal(typeof a.answer, "string");
        checkProviderEvents(a);
        if (arm === "base")
          assert.ok(a.answer === a.providerAnswer, "Baseline answer changed");
        else changes.push(...citationChanges(a, task.source));
      }
      if (a.grade && privateRoot) {
        const input = graderInput(privateRoot, m, task, a);
        same(grade(input), a.grade);
        if (audit && arm === "candidate")
          raw.push({
            ...a,
            grade: grade({ ...input, answer: a.providerAnswer }),
          });
      }
    }
    totals[arm] = summarize(rows);
    same(totals[arm], c.totals[arm]);
  }
  const {
    wins,
    losses,
    ties,
    unknown,
    unsupported,
    regressions,
    improvements,
    tasks,
  } = pairedResults(
    m,
    attempts,
    (t) =>
      t?.status === "complete" || (!reliability && t?.status === "timeout"),
    reliability && c.pairs,
  );
  for (const [key, value] of Object.entries({
    wins,
    losses,
    ties,
    regressions,
    improvements,
  }))
    same(value, c[key]);
  const savings = unknown ? null : estimate(tasks);
  const ci = savings === null ? null : interval(tasks);
  const largest = Math.max(...tasks.map((x) => x.bytes)),
    omit = tasks.find((x) => x.bytes === largest);
  const withoutLargest =
    savings === null ? null : estimate(tasks.filter((x) => x !== omit));
  same(savings, c.savings);
  same(withoutLargest, c.withoutLargest);
  if (ci) {
    same(ci[0], c.interval[0]);
    same(ci[1], c.interval[1]);
  } else same(null, c.interval);
  let verdict = "inconclusive";
  const stats = reliability ? reliabilityStats(tasks, totals, unknown) : null;
  if (stats) {
    same(stats, c.reliability);
    if (!unknown)
      verdict = reliabilityVerdict(
        m,
        stats,
        totals,
        losses || unsupported.length || regressions.length,
      );
  } else if (!unknown) {
    if (unsupported.length || regressions.length)
      verdict = savings > 0 ? "trade-off" : "reject";
    else if (savings !== null && savings < 25) verdict = "reject";
    else if (savings >= 25 && ci?.[0] > 0) verdict = approval(m);
  }
  same(verdict, c.verdict);
  return {
    id: c.id,
    verdict,
    regraded: Boolean(privateRoot),
    totals,
    wins,
    ties,
    losses,
    unknown,
    unsupported,
    regressions,
    improvements,
    savings,
    interval: ci,
    withoutLargest,
    ...(stats && { reliability: stats }),
    ...(audit && {
      hookAudit: hookAudit(
        m,
        c.candidate.attempts.filter((a) => a.status === "complete"),
        raw,
        changes,
        Boolean(privateRoot),
      ),
    }),
    ...(audit &&
      privateRoot &&
      unknown > 0 && {
        savedTraceAudit: savedTraceAudit(c, privateRoot, byId),
      }),
    tasks,
  };
}

if (import.meta.main) {
  const [directory, privateRoot] = process.argv.slice(2);
  const data = read(join(directory, "comparison.json"));
  same(read(join(directory, "SHA256SUMS")), hash(data) + "  comparison.json\n");
  console.log(
    JSON.stringify(recompute(JSON.parse(data), privateRoot), null, 2),
  );
}
