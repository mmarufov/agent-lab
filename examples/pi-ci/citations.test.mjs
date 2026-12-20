import { strict as assert } from "node:assert";
import test from "node:test";
import install, { anchor } from "./citations/index.ts";
import { normalize } from "./adapter.mjs";

const row = 'Compile "line":"L1234" failed 🐞';
const log = "L0001 Setup complete\nL0002 " + row + "\nL0003 Setup repeated\n";
const draft = JSON.stringify(
  {
    outcome: "failed",
    evidence: [
      { quote: row, line: "L0003" },
      { line: "L0001", quote: "Setup complete" },
    ],
  },
  null,
  2,
);
const expected = draft.replace("L0003", "L0002");

test("exact unique source line only, even with quoted JSON, Unicode and fences", () => {
  for (const wrap of [
    (s) => s,
    (s) => "  \x60\x60\x60json\n" + s + "\n\x60\x60\x60\n",
  ]) {
    assert.equal(anchor(wrap(draft), log), wrap(expected));
    assert.equal(anchor(wrap(expected), log), wrap(expected));
  }
  assert.equal(anchor(draft, log + "L0004 " + row + "\n"), draft);
  assert.equal(
    anchor(draft, log + "\n[4 more lines in file. Use offset=4 to continue.]"),
    draft,
  );
  assert.equal(anchor(draft, log.replace("L0001", "L0008")), draft);
});

test("leave invented, ambiguous, malformed, contradictory and unnumbered claims alone", () => {
  for (const text of [
    draft.slice(1),
    "Here is my answer\n" + draft,
    draft.replace("failed 🐞", "failed!"),
    draft.replace("{", '{"outcome":"healthy",'),
    draft + "{}",
    draft.replace('"line": "L0003"', '"line": "L0003", "li\\u006ee": "L0003"'),
    draft.replace('"line": "L0003"', '"li\\u006ee": "L0003"'),
    draft.replace("L0003", "L3"),
    draft.replace("L0003", "L0003\n"),
    draft.replace("failed", "failed first"),
    draft.replace("L0003", "L0002"),
    ...["🐞", "Setup", "L0002", "   ", "Setup\ncomplete", "x".repeat(321)].map(
      (quote) =>
        JSON.stringify({
          outcome: "failed",
          evidence: [{ line: "L0003", quote }],
        }),
    ),
  ])
    assert.equal(anchor(text, log), text);
});

test("use this prompt's complete read only, ignore error, range, tool turns and stopped streams", () => {
  const hooks = {};
  install({ on: (event, fn) => (hooks[event] = fn) });
  const read = (input = {}, override = {}) =>
    hooks.tool_result(
      {
        toolName: "read",
        isError: false,
        input: { path: "ci.log", ...input },
        content: [{ type: "text", text: log }],
        ...override,
      },
      { cwd: "/work" },
    );
  const message = {
    role: "assistant",
    stopReason: "stop",
    content: [{ type: "thinking" }, { type: "text", text: draft }],
    usage: { totalTokens: 8 },
  };
  const finalize = (patch = {}) =>
    hooks.message_end({ message: { ...message, ...patch } });
  for (const send of [
    () => read({ path: "other/ci.log" }),
    () => read({ offset: 2 }),
    () => read({ limit: -1 }),
    () => read({}, { isError: true }),
    () => read({}, { toolName: "grep" }),
  ]) {
    send();
    assert.equal(finalize(), undefined);
  }
  for (const input of [
    { path: "./ci.log" },
    { path: "/work/ci.log" },
    { limit: 1000, offset: 0 },
  ]) {
    read(input);
    for (const stopReason of ["length", "toolUse", "error", "aborted"])
      assert.equal(finalize({ stopReason }), undefined);
    assert.equal(finalize({ role: "user" }), undefined);
    assert.equal(
      finalize({ content: [...message.content, { type: "toolCall" }] }),
      undefined,
    );
    const edit = finalize().message;
    assert.equal(edit.content[1].text, expected);
    assert.equal(edit.usage, message.usage);
    assert.equal(edit.content[0], message.content[0]);
    assert.equal(message.content[1].text, draft);
    hooks.before_agent_start();
    assert.equal(finalize(), undefined);
  }
});

function recorded({
  before = draft,
  after = expected,
  source = log,
  returned = source,
  sent = returned,
  variant = "candidate",
  error = false,
  settled = after,
  finish = "stop",
} = {}) {
  const args = { path: "ci.log" };
  const call = { toolCallId: "1", toolName: "read" };
  const tool = { id: "1", name: "read", args };
  const assistant = (content, stopReason) => ({
    role: "assistant",
    stopReason,
    content,
  });
  const end = (text) => assistant([{ type: "text", text }], finish);
  const events = [
    { type: "session" },
    {
      type: "message_end",
      message: assistant(
        [{ type: "toolCall", id: "1", name: "read", arguments: args }],
        "toolUse",
      ),
    },
    { type: "tool_execution_start", ...call, args },
    {
      type: "tool_execution_end",
      ...call,
      result: { content: [{ type: "text", text: returned }] },
      isError: error,
    },
    { type: "message_end", message: end(after) },
    { type: "agent_end", messages: [end(settled)] },
    { type: "agent_settled", aborted: false },
  ];
  return normalize(
    events.map((e) => JSON.stringify(e)).join("\n"),
    [
      {
        context: 32768,
        answer: "",
        finish: "tool_calls",
        tools: [tool],
        sent: [],
      },
      {
        context: 32768,
        answer: before,
        finish,
        tools: [],
        sent: [{ id: "1", text: sent }],
      },
    ],
    variant ? { variant, source } : undefined,
  );
}

test("trusted recorder binds original and delivered answers, rejects edits outside policy", () => {
  const result = recorded();
  assert.equal(result.providerAnswer, draft);
  assert.equal(result.answer, expected);
  assert.equal(recorded({ variant: "base", after: draft }).answer, draft);
  for (const invalid of [
    { variant: "base" },
    { variant: null },
    { settled: draft },
    { finish: "length" },
    { error: true },
    { after: expected.replace("failed", "healthy") },
    { after: expected.replace("🐞", "🐛") },
    { after: expected.replace("L0002", "L0001") },
    { after: expected.replace("\n", " ") },
    { before: draft.replace("{", '{"outcome":"failed",') },
    { source: log + "L0004 " + row + "\n" },
    { sent: log.trimEnd() },
    { returned: log.slice(0, -5) },
    { before: draft.replace("L0003", "invalid") },
    { after: expected.replace("L0001", "L0003") },
  ])
    assert.throws(() => recorded(invalid));
});
