import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { move, view } from "./unchanged.mjs";
import { view as originalView } from "./conflicts.mjs";

const zone = "Asia/Kolkata";
const event = { id: "a", title: "Run", start: "2028-03-04T09:00:00Z", end: "2028-03-04T10:00:00Z" };
const other = {
  id: "b",
  title: "Study",
  start: "2028-03-04T11:00:00Z",
  end: "2028-03-04T12:00:00Z",
};
const calendar = { ok: true, events: [other, event] };
const noWrite = () => assert.fail("unexpected write");

test("an off-grid conflict is still rejected even if the example list is empty", async (t) => {
  session(t);
  const tiny = { ...event, end: "2028-03-04T09:05:00Z" };
  const odd = { ...other, start: "2028-03-04T10:07:00Z", end: "2028-03-04T10:10:00Z" };
  view({ ok: true, events: [tiny, odd] }, zone);
  const busy = await move({ id: tiny.id, start: "2028-03-04T10:06:00Z" }, zone, noWrite);
  assert.equal(busy.status, "CONFLICT");
  const unchanged = await move({ id: tiny.id, start: tiny.start }, zone, noWrite);
  assert.equal(unchanged.ok, false);
  assert.deepEqual(unchanged.blockedStartExamples, []);
});

function session(t) {
  const home = mkdtempSync(join(tmpdir(), ".policy-test-"));
  const state = join(home, "state");
  mkdirSync(state);
  const env = process.env;
  process.env = { ...env, HOME: home, OPENCLAW_STATE_DIR: state };
  t.after(() => {
    process.env = env;
    rmSync(home, { recursive: true });
  });
}

test("same instant in another offset blocks even a free retry after reload and re-read", async (t) => {
  session(t);
  assert.deepEqual(view(calendar, zone), originalView(calendar, zone));
  const result = await move({ id: "a", start: "2028-03-04T14:30:00+05:30" }, zone, noWrite);
  assert.equal(result.ok, false);
  assert.equal(result.status, undefined);
  assert.equal(result.blockedStartExamples.length, 7);
  assert.match(result.blockedStartExamples[0], /3:45/);
  assert.match(result.blockedStartExamples.at(-1), /5:15/);
  const reloaded = await import("./unchanged.mjs?reload");
  reloaded.view(calendar, zone);
  for (const id of ["a", "b"]) {
    const retry = await reloaded.move({ id, start: "2028-03-04T13:00:00Z" }, zone, noWrite);
    assert.equal(retry.ok, false);
    assert.match(retry.reason, /read-only/);
  }
});

test("an unchanged instant with no other meetings never asserts a conflict", async (t) => {
  session(t);
  view({ ok: true, events: [event] }, zone);
  const result = await move({ id: "a", start: event.start }, zone, noWrite);
  assert.equal(result.ok, false);
  assert.equal(result.status, undefined);
  assert.deepEqual(result.blockedStartExamples, []);
});

test("a new session blocks overlap but permits a touching move and remembers its start", async (t) => {
  session(t);
  const proposal = { id: "a", start: event.end };
  assert.equal((await move(proposal, zone, noWrite)).ok, false);
  view(calendar, zone);
  const busy = await move({ id: "a", start: "2028-03-04T10:00:01Z" }, zone, noWrite);
  assert.equal(busy.status, "CONFLICT");
  const write = t.mock.fn((args) => ({ ok: true, event: { ...event, ...args, end: other.start } }));
  assert.equal((await move(proposal, zone, write)).ok, true);
  assert.equal(write.mock.callCount(), 1);
  assert.deepEqual(write.mock.calls[0].arguments, [proposal]);
  assert.equal((await move(proposal, zone, noWrite)).ok, false);
});

test("the fall-back hour gives two different offsets for the same wall time", async (t) => {
  session(t);
  const repeated = { ...other, start: "2028-11-05T05:00:00Z", end: "2028-11-05T06:30:00Z" };
  const tz = "America/New_York";
  view({ ok: true, events: [event, repeated] }, tz);
  const result = await move({ id: event.id, start: event.start }, tz, noWrite);
  const one = result.blockedStartExamples.filter((s) => /1:00 AM/.test(s));
  assert.equal(one.length, 2);
  assert.notEqual(one[0], one[1]);
});

test("invalid input is refused and examples stay bounded on long events", async (t) => {
  session(t);
  const long = { ...other, end: "2029-01-01T12:00:00Z" };
  view({ ok: true, events: [event, long] }, zone);
  for (const args of [
    { id: "missing", start: event.start },
    { id: event.id, start: "2028-03-04T15:30:00" },
    { id: event.id, start: "bad-offsetZ" },
  ])
    assert.equal((await move(args, zone, noWrite)).ok, false);
  const result = await move({ id: event.id, start: event.start }, zone, noWrite);
  assert.equal(result.blockedStartExamples.length, 32);
});
