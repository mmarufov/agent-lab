// This integration test runs against actual Radicale. No inference or invites.
import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { launch } from "./service.mjs";
import { approvedWrites } from "./approved-writes.mjs";
import { move, view } from "./safe.mjs";

const python = process.env.AGENT_LAB_CALENDAR_PYTHON;
const calendar = [
  {
    id: "aa",
    start: "2027-06-02T14:00:00Z",
    end: "2027-06-02T14:30:00Z",
    title: "Review",
  },
  {
    id: "bb",
    start: "2027-06-03T15:00:00Z",
    end: "2027-06-03T15:30:00Z",
    title: "Review",
  },
];
const action = { op: "move", id: "aa", start: "2027-06-04T14:00:00Z" };
async function live(events, run) {
  const raw = mkdtempSync(join(tmpdir(), "cal-approval-"));
  try {
    const s = await launch(python, raw, AbortSignal.timeout(12000), events);
    try {
      await run(s);
    } finally {
      await s.close();
    }
  } finally {
    rmSync(raw, { recursive: true, force: true });
  }
}
const approve = (s) => ({
  id: action.id,
  start: action.start,
  etag: s.before.resources.aa.etag,
  expiresAt: Date.now() + 60000,
});
const options = {
  skip: python ? false : "Set AGENT_LAB_CALENDAR_PYTHON to a pinned venv",
};
test(
  "without external approval, unsafe proposals cannot commit",
  options,
  async () => {
    for (const [request, events] of [
      ["Move Review to 2 pm on June 4.", calendar],
      [
        "Move Review to 2 pm on June 4 only after I give the go-ahead.",
        calendar.slice(0, 1),
      ],
    ])
      await live(events, async (s) => {
        const gated = approvedWrites(s);
        const listed = await gated.request({ op: "list" });
        const data = view(listed, "UTC", request);
        let proposed = 0;
        const result = await move(
          { id: "aa", day: "2027-06-04", times: ["2 pm"], timezone: "UTC" },
          "UTC",
          (args) => {
            proposed++;
            return gated.request({ op: "move", ...args });
          },
          data,
        );
        // Preserve the failing examples that motivated a service-side control.
        assert.equal(proposed, 1);
        assert.equal(result.ok, false);
        assert.deepEqual(await s.request({ op: "snapshot" }), s.before);
      });
  },
);
test(
  "restrict exact target, expiry, extra fields and concurrent duplicates",
  options,
  () =>
    live(calendar, async (s) => {
      const grant = approve(s);
      assert.throws(() => approvedWrites(s, { ...grant, etag: "stale" }));
      assert.equal(
        (await approvedWrites(s, { ...grant, expiresAt: 0 }).request(action))
          .ok,
        false,
      );
      const gated = approvedWrites(s, grant);
      grant.id = "bb";
      for (const change of [
        { id: "bb" },
        { start: "2027-06-04T18:00:00Z" },
        { start: "2027-06-07T03:30:00Z" },
        { end: "2027-06-04T15:00:00Z" },
      ])
        assert.equal((await gated.request({ ...action, ...change })).ok, false);
      const replies = await Promise.all([
        gated.request(action),
        gated.request(action),
      ]);
      assert.deepEqual(
        replies.map((r) => r.ok),
        [true, false],
      );
      const final = await s.request({ op: "snapshot" });
      assert.equal(final.moves.length, 1);
      assert.equal(final.moves[0].start, action.start);
      assert.deepEqual(final.resources.bb, s.before.resources.bb);
    }),
);
test(
  "rewriting the original time cannot count as a move or bump the event revision",
  options,
  () =>
    live(calendar, async (s) => {
      const start = calendar[0].start;
      const grant = { ...approve(s), start };
      const reply = await approvedWrites(s, grant).request({ ...action, start });
      assert.equal(reply.ok, false);
      assert.equal(reply.reason, "Already at requested time");
      assert.deepEqual(await s.request({ op: "snapshot" }), s.before);
    }),
);
test(
  "a stale snapshot or partial overlap blocks even an authorized move",
  options,
  () =>
    live(calendar, async (s) => {
      const grant = approve(s);
      const conflict = { ...grant, start: "2027-06-03T14:45:00Z" };
      assert.equal(
        (
          await approvedWrites(s, conflict).request({
            ...action,
            start: conflict.start,
          })
        ).ok,
        false,
      );
      const gated = approvedWrites(s, grant);
      assert.ok((await s.request({ ...action, id: "bb" })).ok);
      assert.equal((await gated.request(action)).ok, false);
      const snapshot = await s.request({ op: "snapshot" });
      assert.equal(snapshot.moves.length, 1);
      assert.deepEqual(snapshot.resources.aa, s.before.resources.aa);
    }),
);
