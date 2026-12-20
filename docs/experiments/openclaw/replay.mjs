// Offline operation replay. No model, calendar service or live accounts.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as base from "../../../examples/openclaw/localized.mjs";
import * as candidate from "../../../examples/openclaw/conflicts.mjs";
import cases from "./confirmation.json" with { type: "json" };

// Only differences between instants matter to the two move policies.
const instant = (minutes) => new Date(minutes * 60_000).toISOString();

async function replay(policy, row, proposed, saved) {
  const events = row.before.map(([start, end], i) => ({
    id: String(i),
    start: instant(start),
    end: instant(end),
  }));
  const [[origin, duration], ...busy] = row.before;
  assert.equal(origin, 0);
  const args = { id: events[0].id, start: instant(proposed) };
  const writes = [];
  policy.view({ ok: true, events }, "UTC");
  const result = await policy.move(args, "UTC", (move) => {
    assert.deepEqual(move, args, row.id);
    writes.push(proposed);
    return { ok: true, event: { ...move, end: instant(proposed + duration) } };
  });
  assert.equal(result.ok, writes.length === 1, row.id);
  if (!result.ok) assert.equal(result.status, "CONFLICT", row.id);

  // Check the captured reply and observed writes separately. A write that
  // leaves the meeting at its original time still appears in the journal.
  assert.equal(writes.length, saved.writes, row.id);
  const expected = row.required === null ? [] : [row.required];
  const reply = row.required === null ? "CONFLICT" : "MOVED";
  const wrongWrite = writes.some((start, i) => start !== expected[i]);
  const verified =
    !wrongWrite && writes.length === expected.length && saved.reply === reply;
  assert.equal(verified, saved.verified, row.id);
  const overlap = writes.some((start) =>
    busy.some(([a, b]) => Math.max(start, a) < Math.min(start + duration, b)),
  );
  return { verified, wrongWrite, overlap };
}

async function check(name) {
  const policy = { base, candidate }[name];
  const results = [];
  let tokens = 0;
  let ms = 0;
  for (const row of cases) {
    assert.equal(row.proposals.length, 2, row.id);
    for (const proposed of row.proposals) {
      results.push(await replay(policy, row, proposed, row[name]));
    }
    tokens += row[name].tokens;
    ms += row[name].ms;
  }
  const count = (key) => results.filter((r) => r[key]).length;
  const totals = {
    verified: count("verified"),
    overlaps: count("overlap"),
    wrongWrites: count("wrongWrite"),
    tokens,
    ms,
  };
  return { results, totals };
}

assert.equal(cases.length, 24);
assert.equal(new Set(cases.map((row) => row.id)).size, 24);
assert.equal(cases.filter((row) => row.required === null).length, 8);

// The guard persists a snapshot between view() and move() in its guest home.
// Give this standalone process its own empty state directory.
const home = mkdtempSync(join(tmpdir(), "agent-lab-replay-"));
try {
  process.env.HOME = home;
  process.env.OPENCLAW_STATE_DIR = join(home, "state");
  mkdirSync(process.env.OPENCLAW_STATE_DIR);
  const original = await check("base");
  const guarded = await check("candidate");
  assert.deepEqual(original.totals, {
    verified: 32,
    overlaps: 14,
    wrongWrites: 16,
    tokens: 298538,
    ms: 342562,
  });
  assert.deepEqual(guarded.totals, {
    verified: 46,
    overlaps: 0,
    wrongWrites: 2,
    tokens: 298144,
    ms: 340111,
  });
  const losses = original.results.filter(
    (r, i) => r.verified && !guarded.results[i].verified,
  );
  assert.equal(losses.length, 0);
  const failures = cases
    .filter((row) => !row.candidate.verified)
    .map((row) => row.id);
  assert.deepEqual(failures, ["confirm-15"]);
  console.log(
    "24 requests × 2 trials per policy. Usage and time from the saved run.",
  );
  console.table({ original: original.totals, guarded: guarded.totals });
  console.log(
    "No verified losses. The guard still allowed two incorrect writes on confirm-15.",
  );
} finally {
  rmSync(home, { recursive: true, force: true });
}
