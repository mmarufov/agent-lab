// After verify-bundle, check the private provider and disk records on the
// recording machine. Never include raw requests or local paths in the output.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { inputs, observed } from "./edit-adapter.mjs";
import { tokenUsage } from "./adapter.mjs";

const sha = (data) => createHash("sha256").update(data).digest("hex");
const read = (path) => JSON.parse(readFileSync(path, "utf8"));
if (process.argv.length !== 3)
  throw Error("Usage: node edit-requests.mjs VERIFIED_BUNDLE");
const c = read(join(process.argv[2], "comparison.json"));
const m = c.base.manifest;
const digestOf = (name) => sha(readFileSync(new URL(name, import.meta.url)));
const retryMode = m.adapter === digestOf("retry-adapter.mjs");
if (!retryMode) assert.equal(m.adapter, digestOf("edit-adapter.mjs"));
else assert(m.runtime.includes(digestOf("edit-adapter.mjs")));
for (const file of ["adapter.mjs", "compact.py"])
  assert(m.runtime.includes(sha(readFileSync(new URL(file, import.meta.url)))));
assert.equal(c.pairs.length, m.cases.length * m.trials);
const matches = [];
let calls = 0;
for (const pair of c.pairs) {
  const { source } = m.cases.find((x) => x.id === pair.caseId);
  const seed =
    parseInt(sha(JSON.stringify([source, pair.trial])).slice(0, 8), 16) &
    0x7fffffff;
  const { original, before } = inputs(source);
  const session = (raw, a, usage, full) => {
    calls++;
    const { payload, reply, digest, context } = read(
      join(raw, "provider.json"),
    );
    const disk = read(join(raw, "disk.json"));
    const file = readFileSync(join(raw, "filter-events.jsonl"), "utf8");
    assert.deepEqual(a.events, [
      "context lock",
      "context before",
      "assistant stop",
      "settled",
    ]);
    assert.equal(a.tools.length, 2);
    assert.equal(a.tools[0].result, file);
    assert.equal(a.tools[1].result, before);
    if (full || Buffer.byteLength(original) < 5000)
      assert.equal(file, original);
    assert.deepEqual(disk, {
      files: ["constraints.txt", "uv.lock"],
      reference: sha(file),
      before,
      answer: a.answer,
    });
    assert.equal(
      digest,
      "500a1f067a9f782620b40bee6f7b0c89e17ae61f686b92c24933e4ca4b2b8b41",
    );
    assert.equal(context, 32768);
    const { messages, ...settings } = payload;
    assert.deepEqual(settings, {
      model: "qwen3:latest",
      temperature: 0.2,
      seed,
      stream: false,
      reasoning_effort: "none",
      max_tokens: 1024,
    });
    assert.deepEqual(observed(messages, m.task, a.tools), a.tools);
    assert.equal(reply.model, settings.model);
    assert.equal(reply.choices.length, 1);
    assert.equal(reply.choices[0].finish_reason, "stop");
    assert.equal(reply.choices[0].message.content, a.providerAnswer);
    assert.deepEqual(tokenUsage(reply.usage), usage);
    const containing = messages.filter((msg) => msg.content.includes(file));
    assert.equal(containing.length, 1);
    containing[0].content = containing[0].content.replace(file, "<REFERENCE>");
    return messages;
  };
  const prompts = ["base", "candidate"].map((variant) => {
    const id = c[variant].manifest.id,
      a = pair[variant];
    assert.match(id, /^exp-[a-f0-9-]{36}$/);
    assert.match(a.id, /^[a-f0-9-]{36}$/);
    const raw = join(".agent-lab", id, "private", a.id);
    assert.equal(a.status, "complete");
    assert.equal(a.grade.checks.find((x) => x.name === "attachments")?.pass, true);
    const retry = a.retry, first = retry?.first ?? a;
    assert.equal(!!retry, retryMode && first.tools[0].sent !== original && first.answer === before);
    assert.equal(a.calls, retry ? 2 : 1);
    const messages = session(raw, a, retry?.lastUsage ?? a.usage, variant === "base" || !!retry);
    if (retry) {
      assert.equal(variant, "candidate");
      assert.deepEqual(messages, session(join(raw, "first"), first, first.usage, false));
      for (const k of Object.keys(a.usage))
        assert.equal(a.usage[k], first.usage[k] + retry.lastUsage[k]);
    }
    return messages;
  });
  assert.deepEqual(prompts[0], prompts[1], "Request changed outside uv.lock");
  matches.push({
    caseId: pair.caseId,
    trial: pair.trial,
    retried: !!pair.candidate.retry,
    seed,
    messages: sha(JSON.stringify(prompts[0])),
  });
}
const { base: b, candidate: d } = c.totals;
assert.equal(calls, b.calls + d.calls);
const gates = {
  coverage: b.attempts === c.expected && d.attempts === c.expected,
  tokens: b.tokens > 0 && d.tokens > 0 && d.tokens <= b.tokens * 0.75,
  perVerified: c.savings >= 25 && c.interval?.[0] > 0,
  elapsed:
    b.elapsedMs > 0 && d.elapsedMs > 0 && d.elapsedMs <= b.elapsedMs * 1.1,
  noLosses: c.losses === 0 && !c.regressions.length,
  noNewUnsupported: c.pairs.every(
    (p) => p.base.grade.unsupported || !p.candidate.grade.unsupported,
  ),
  lockedFinal: m.split === "final" && !!m.series,
  agentLab: c.verdict === "ship",
};
const pass = Object.values(gates).every(Boolean);
console.log(
  JSON.stringify(
    { comparison: c.id, gates, pass, calls, matchedRequests: matches.length, matches },
    null,
    2,
  ),
);
if (!pass) process.exitCode = 1;
