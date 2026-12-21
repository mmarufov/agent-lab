// Optional on the machine that ran the experiment. The public bundles omit
// private provider files. This check reads those files without invoking a model.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { readBundle, verify } from "./verify.mjs";

const [, , directory, store] = process.argv;
if (!directory || !store) throw Error("Use: node verify-provider.mjs BUNDLE PROJECT/.agent-lab");
const bundle = readBundle(directory);
const result = verify(bundle);
const read = path => JSON.parse(readFileSync(path, "utf8"));
let turns = 0;
const prompts = new Map();
for (const variant of ["base", "candidate"]) {
  const { manifest, attempts } = bundle[variant];
  assert.match(manifest.id, /^exp-[0-9a-f-]{36}$/);
  const run = join(store, manifest.id);
  const runtime = JSON.parse(manifest.runtime.slice(manifest.runtime.indexOf("{")));
  assert.deepEqual(read(join(run, "manifest.json")), manifest);
  for (const a of attempts) {
    assert.match(a.id, /^[0-9a-f-]{36}$/);
    const raw = join(run, "private", a.id);
    const files = readdirSync(raw).filter(name => name.startsWith("provider-")).sort();
    assert.deepEqual(files, ["provider-1.json", "provider-2.json"]);
    const [first, last] = files.map(file => read(join(raw, file)));
    const [input, tool] = a.tools;
    const key = a.caseId + "/" + a.trial;
    if (variant === "base") prompts.set(key, first.payload);
    else assert.deepEqual(first.payload, prompts.get(key), "Unmatched first model request");
    assert.equal(first.payload.messages.length, 2);
    assert.equal(first.payload.messages[0].role, "system");
    assert.deepEqual(first.payload.messages[1], { role: "user", content: input.sent });
    assert.deepEqual(first.request.messages, first.payload.messages);
    const calls = first.reply.message.tool_calls;
    assert.equal(calls.length, 1);
    assert.equal(calls[0].function.name, tool.name);
    assert.deepEqual(calls[0].function.arguments, tool.args);
    assert.deepEqual(last.payload.messages, [...first.payload.messages, first.reply.message,
      { role: "tool", tool_name: tool.name, content: tool.sent }]);
    const replayed = last.request.messages[2].tool_calls;
    assert.equal(replayed.length, 1);
    assert.equal(replayed[0].id, tool.id);
    assert.equal(replayed[0].function.name, tool.name);
    assert.deepEqual(JSON.parse(replayed[0].function.arguments), tool.args);
    assert.deepEqual(last.request.messages[3], { role: "tool", tool_call_id: tool.id, content: tool.sent });
    assert.deepEqual(last.reply.message, { role: "assistant", content: a.answer });

    const source = manifest.cases.find(c => c.id === a.caseId).source;
    for (const [i, turn] of [first, last].entries()) {
      const { pinned, request, payload, reply } = turn;
      const seed = createHash("sha256").update(JSON.stringify([manifest.seed, a.trial, source, i + 1]))
        .digest().readUInt32BE() >>> 1;
      assert.deepEqual(payload.options, { num_ctx: 8192, num_predict: 512, temperature: 0.2, seed });
      assert.equal(payload.stream, false);
      assert.equal(payload.think, false);
      assert.deepEqual(payload.tools, first.payload.tools);
      assert.deepEqual(request.tools, payload.tools);
      for (const field of ["version", "name", "digest", "context", "maxTokens"])
        assert.equal(pinned[field], runtime[field]);
      for (const item of [request, payload, reply]) assert.equal(item.model, runtime.name);
      assert.equal(reply.done, true);
      assert.equal(reply.done_reason, "stop");
      const { prompt_eval_count: prompt, eval_count: output, prompt_eval_cached_count: cacheRead = 0 } = reply;
      assert.deepEqual(a.callUsage[i], {
        input: prompt - cacheRead, output, cacheRead, cacheWrite: 0, totalTokens: prompt + output,
      });
      turns++;
    }
  }
}
console.log(JSON.stringify({ ...result, turns }, null, 2));
