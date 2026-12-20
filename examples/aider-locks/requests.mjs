// Run after verify-bundle on the recording machine. Full provider requests
// stay private. The portable bundle contains the attachment and source.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { capture, question, tokenUsage } from "./adapter.mjs";

const read = (file) => JSON.parse(readFileSync(file, "utf8"));
const sha = (data) => createHash("sha256").update(data).digest("hex");
if (process.argv.length !== 3)
  throw Error("Usage: node requests.mjs VERIFIED_BUNDLE");
const c = read(join(process.argv[2], "comparison.json"));
const m = c.base.manifest;
assert.equal(
  m.adapter,
  sha(readFileSync(new URL("./adapter.mjs", import.meta.url))),
);
assert.equal(c.pairs.length, m.cases.length * m.trials);
const inputs = new Map(m.cases.map((x) => [x.id, x.source]));
const hashes = [];
for (const pair of c.pairs) {
  const source = inputs.get(pair.caseId);
  const prompts = [];
  const seed =
    parseInt(sha(JSON.stringify([source, pair.trial])).slice(0, 8), 16) &
    0x7fffffff;
  for (const variant of ["base", "candidate"]) {
    const run = c[variant].manifest,
      a = pair[variant];
    assert.match(run.id, /^exp-[a-f0-9-]{36}$/);
    assert.match(a.id, /^[a-f0-9-]{36}$/);
    assert.equal(a.status, "complete");
    assert.equal(a.calls, 1);
    assert.deepEqual(a.events, ["context lock", "assistant stop", "settled"]);
    assert.equal(a.tools.length, 1);
    assert.equal(
      a.grade.checks.find((k) => k.name === "attachment")?.pass,
      true,
    );
    const raw = join(".agent-lab", run.id, "private", a.id);
    const { payload, reply, digest, context } = read(
      join(raw, "provider.json"),
    );
    assert.equal(context, 32768);
    assert.equal(
      digest,
      "500a1f067a9f782620b40bee6f7b0c89e17ae61f686b92c24933e4ca4b2b8b41",
    );
    const file = readFileSync(join(raw, "filter-events.jsonl"), "utf8");
    if (variant === "base") assert.equal(file, source);
    assert.equal(file, a.tools[0].result);
    const task = question(run.task, source);
    const sent = capture(payload.messages, task, file);
    assert.equal(sent, a.tools[0].sent);
    assert.equal(payload.seed, seed);
    assert.equal(payload.model, "qwen3:latest");
    assert.equal(payload.stream, false);
    assert.equal(payload.reasoning_effort, "none");
    assert.equal(payload.temperature, 0.2);
    assert.equal(payload.max_tokens, 256);
    assert.equal(reply.model, payload.model);
    assert.equal(reply.choices.length, 1);
    assert.equal(reply.choices[0].finish_reason, "stop");
    assert.equal(reply.choices[0].message.content, a.answer);
    assert.deepEqual(tokenUsage(reply.usage), a.usage);
    const where = payload.messages.filter((msg) => msg.content.includes(sent));
    assert.equal(where.length, 1);
    where[0].content = where[0].content.replace(sent, "<ATTACHMENT>");
    prompts.push(payload);
  }
  assert.deepEqual(prompts[0], prompts[1], "Only the reference may differ");
  hashes.push({
    caseId: pair.caseId,
    trial: pair.trial,
    seed,
    matched: sha(JSON.stringify(prompts[0])),
  });
}
const { base: b, candidate: d } = c.totals;
const change = (x, y) => 100 * (y / x - 1);
const gates = {
  complete: b.attempts === c.expected && d.attempts === c.expected,
  rawSavings: b.tokens > 0 && d.tokens > 0 && d.tokens <= b.tokens * 0.75,
  perVerified: c.savings >= 25 && c.interval?.[0] > 0,
  elapsed:
    b.elapsedMs > 0 && d.elapsedMs > 0 && d.elapsedMs <= b.elapsedMs * 1.1,
  noLostAnswers: c.losses === 0 && !c.regressions.length,
  noNewUnsupported: c.pairs.every(
    ({ base, candidate }) =>
      !candidate.grade.unsupported || base.grade.unsupported,
  ),
  lockedFinal: m.split === "final" && c.verdict === "ship" && !!m.series,
};
const adopt = Object.values(gates).every(Boolean);
console.log(
  JSON.stringify(
    {
      comparison: c.id,
      adopt,
      gates,
      totalTokenChange: change(b.tokens, d.tokens),
      elapsedChange: change(b.elapsedMs, d.elapsedMs),
      matchedRequests: hashes.length,
      hashes,
    },
    null,
    2,
  ),
);
if (!adopt) process.exitCode = 1;
