import { test } from "node:test";
import assert from "node:assert/strict";
import { parse, model, transcript } from "./recorder.mjs";
const totals = {
  prompt_tokens: 100,
  completion_tokens: 5,
  prompt_tokens_details: { cached_tokens: 80 },
  total_tokens: 105,
};
const frame = (x) => "data: " + JSON.stringify({ model, ...x }) + "\n\n";
const stream =
  frame({ choices: [{ delta: { content: "MOVED" }, finish_reason: "stop" }] }) +
  frame({ choices: [], usage: totals }) +
  "data: [DONE]\n";
test("cache reads are included once and stream truncation and usage drift fail", () => {
  assert.deepEqual(parse(stream).usage, {
    input: 20,
    output: 5,
    cacheRead: 80,
    cacheWrite: 0,
    totalTokens: 105,
  });
  for (const s of [
    stream.replace("105", "115"),
    stream.replace("[DONE]", ""),
    stream.replace(model, "wrong"),
    stream.replace("stop", "tool_calls"),
    stream.slice(0, 140),
  ])
    assert.throws(() => parse(s));
});
test("preserve tool id and arguments across event frames", () => {
  const delta = (x, end) =>
    frame({
      choices: [
        { delta: { tool_calls: [{ index: 0, ...x }] }, finish_reason: end },
      ],
    });
  const text =
    delta({
      id: "call_1",
      function: { name: "calendar_move", arguments: '{"id":"ab' },
    }) +
    delta({ function: { arguments: 'c"}' } }, "tool_calls") +
    frame({ choices: [], usage: totals }) +
    "data: [DONE]\n";
  assert.deepEqual(parse(text).tools, [
    { id: "call_1", name: "calendar_move", args: { id: "abc" } },
  ]);
});
test("OpenClaw must agree about usage, provider, turns, delivered reply and operations", () => {
  const meta = {
    agentHarnessId: "openclaw",
    model,
    provider: "localbench",
    usage: { total: 105 },
    assistantTurns: 1,
  };
  const collect = (update = {}, text = "MOVED", ops = []) =>
    transcript(
      [{ stream }],
      ops,
      { meta: { agentMeta: { ...meta, ...update } }, payloads: [{ text }] },
      "request",
    );
  assert.equal(collect().answer, "MOVED");
  for (const update of [
    { provider: "other" },
    { assistantTurns: 2 },
    { agentHarnessId: "other" },
    { usage: { total: 110 } },
    { terminalReceipt: { rerouted: true } },
  ])
    assert.throws(() => collect(update));
  assert.throws(() => collect({}, "FAILED"));
  assert.throws(() => collect({}, "MOVED", [{ id: "extra" }]));
});
