import test from "node:test";
import assert from "node:assert/strict";
import { billed, needsRetry } from "./retry-adapter.mjs";
import { inputs } from "./edit-adapter.mjs";

const source = "L0001 # Inventory: alpha, beta, gamma\nL0002 version = 1\nL0003 [[package]]\n";
const { original, before } = inputs(source);
const first = {
  answer: before,
  events: ["assistant stop", "settled"],
  tools: [{ sent: "version = 1\n" }],
  usage: { input: 100, output: 20, cacheRead: 3, cacheWrite: 0, totalTokens: 123 },
  calls: 1,
};

test("route by changed context and unchanged bytes, never expected labels", () => {
  assert(needsRetry(first, source));
  assert(!needsRetry({ ...first, tools: [{ sent: original }] }, source));
  assert(!needsRetry({ ...first, answer: before + "\n" }, source));
  assert(!needsRetry({ ...first, events: ["assistant length", "settled"] }, source));
});

test("a second no-op is still billed and remains the final outcome", () => {
  const last = { ...first, usage: { ...first.usage, input: 500, totalTokens: 523 } };
  const combined = billed(first, last);
  assert.equal(combined.answer, before);
  assert.equal(combined.calls, 2);
  assert.equal(combined.retry.first, first);
  assert.equal(combined.retry.lastUsage, last.usage);
  assert.deepEqual(combined.usage, {
    input: 600, output: 40, cacheRead: 6, cacheWrite: 0, totalTokens: 646,
  });
});
