import { strict as assert } from "node:assert";
import test from "node:test";
import { completion, normalize, doctor } from "./adapter.mjs";

const args = { path: "ci.log" };
const source = "L0001 Example line";
const spec = { type: "toolCall", name: "read", id: "read-A", arguments: args };
const usage = {
  input: 120,
  output: 41,
  cacheRead: 3,
  cacheWrite: 0,
  totalTokens: 164,
};
const provider = {
  prompt_tokens: 123,
  completion_tokens: 41,
  total_tokens: 164,
};
const message = (content, stopReason) => ({
  type: "message_end",
  message: { role: "assistant", content, stopReason, usage },
});
const call = { toolName: "read", toolCallId: spec.id };
function records() {
  return [
    {
      usage: provider,
      context: 32768,
      tools: [{ id: spec.id, name: "read", args }],
      answer: "",
      finish: "tool_calls",
      sent: [],
    },
    {
      usage: provider,
      context: 32768,
      tools: [],
      answer: "done",
      finish: "stop",
      sent: [{ id: spec.id, text: source }],
    },
  ];
}
function trace() {
  return [
    { type: "session" },
    message([spec], "toolUse"),
    { type: "tool_execution_start", ...call, args },
    {
      type: "tool_execution_end",
      ...call,
      result: { content: [{ text: source }] },
      isError: false,
    },
    message([{ type: "text", text: "done" }], "stop"),
    { type: "agent_end", willRetry: false },
    { type: "agent_settled", aborted: false },
  ];
}
const decode = (rows, r) =>
  normalize(rows.map((row) => JSON.stringify(row)).join("\n") + "\n", r);
test("one finalized assistant message per provider call and exact request exposure", () => {
  const out = decode(trace(), records());
  assert.equal(out.calls, 2);
  assert.equal(out.usage.totalTokens, 328);
  assert.equal(out.tools[0].sent, source);
  const r = records();
  r[0].usage = null;
  assert.equal(decode(trace(), r).usage, null);
});
test("reject incomplete traffic, altered tool identities, wrong usage and forged claims", () => {
  for (const mutate of [
    (rows) => rows.pop(),
    (rows) => rows.splice(2, 1),
    (rows) => rows.splice(3, 1),
    (rows) => (rows[6].aborted = true),
    (rows) => (rows[5].willRetry = true),
    (rows) => (rows[3].toolCallId = "other"),
    (rows) => (rows[2].args = { path: "fake" }),
    (rows) => (rows[4].message.stopReason = "length"),
    (rows) => rows.splice(2, 0, { type: "auto_retry_start" }),
    (_, r) => r.pop(),
    (_, r) => (r[0].finish = "length"),
    (_, r) => (r[1].answer = "different"),
    (_, r) => (r[0].tools = []),
    (_, r) => (r[1].sent = []),
    (_, r) => (r[1].context = 4096),
    (_, r) => (r[0].usage = { ...provider, total_tokens: 4 }),
  ]) {
    const rows = trace(),
      r = records();
    mutate(rows, r);
    assert.throws(() => decode(rows, r));
  }
});
test("join streamed tool arguments and check termination without recording hidden reasoning", () => {
  const frame = (delta, finish_reason = null) =>
    "data: " + JSON.stringify({ choices: [{ delta, finish_reason }] }) + "\n\n";
  const raw =
    frame({ reasoning: "private" }) +
    frame({
      tool_calls: [
        {
          index: 0,
          id: "id",
          function: { name: "read", arguments: '{"path":' },
        },
      ],
    }) +
    frame(
      { tool_calls: [{ index: 0, function: { arguments: '"ci.log"}' } }] },
      "tool_calls",
    );
  assert.throws(() => completion(raw));
  const result = completion(raw + "data: [DONE]\n\n");
  assert.deepEqual(result.tools, [{ id: "id", name: "read", args }]);
  assert.ok(!JSON.stringify(result).includes("private"));
});
test("the baseline has no injected code", async () => {
  await assert.rejects(doctor(".", {}, "extension"), /empty/);
});

test("retains usage for a settled token limit only when both sides confirm it", () => {
  const rows = trace(), r = records();
  rows[4].message.stopReason = r[1].finish = "length";
  const out = decode(rows, r);
  assert.equal(out.usage.totalTokens, 328);
  assert.equal(out.events.at(-2), "assistant length");
  assert.equal(out.answer, "done");
  rows.pop();
  assert.throws(() => decode(rows, r));
});
