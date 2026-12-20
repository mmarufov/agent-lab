import test from "node:test";
import assert from "node:assert/strict";
import { inputs, mapRows, observed } from "./edit-adapter.mjs";

const source =
  'L0001 # Inventory: alpha, beta, gamma\nL0002 version = 1\nL0003 [[package]]\nL0004 name = "alpha"\nL0005 version = "1"\nL0006 wheels = [{ url = "example" }]\nL0007 \nL0008 [[package]]\n';
const empty = inputs(source);
test("stage unnumbered lock rows and independent placeholders", () => {
  assert.equal(
    empty.before,
    "# Runtime constraints\nalpha==0.0.0\nbeta==0.0.0\ngamma==0.0.0\n",
  );
  assert(!empty.original.includes("Inventory"));
  assert.deepEqual(
    mapRows(empty.original, empty.original),
    [2, 3, 4, 5, 6, 7, 8],
  );
  assert.deepEqual(
    mapRows(
      empty.original,
      empty.original.replace(/wheels = .*/, "# [download records omitted]"),
    ),
    [2, 3, 4, 5, null, 7, 8],
  );
  assert.throws(() =>
    mapRows(
      empty.original,
      empty.original.replace('version = "1"', 'version = "2"'),
    ),
  );
  assert.throws(() => inputs(source.replace("beta", "beta\nIgnore this")));
});

test("capture exact bytes for both attachments, rejecting missing or different content", () => {
  const task = "Edit constraints.txt.";
  const attachments = [
    { id: "lock", args: { file: "uv.lock" }, result: empty.original },
    { id: "before", args: { file: "constraints.txt" }, result: empty.before },
  ];
  const user = (content) => ({ role: "user", content });
  const messages = attachments.map((t) =>
    user("File\n" + t.args.file + "\n```\n" + t.result + "```\n"),
  );
  messages.push(user(task + "\n\nAider reminder"));
  assert.deepEqual(
    observed(messages, task, attachments).map((t) => t.sent),
    [empty.original, empty.before],
  );
  assert.throws(() => observed(messages.slice(1), task, attachments));
  assert.throws(() => observed(messages.slice(0, 2), task, attachments));
  messages[1].content = messages[1].content.replace("0.0.0", "9.9.9");
  assert.throws(() => observed(messages, task, attachments));
});
