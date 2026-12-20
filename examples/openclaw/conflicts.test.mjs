import { strict as assert } from "node:assert";
import { test } from "node:test";
import { mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import * as original from "./localized.mjs";
import * as guarded from "./conflicts.mjs";
const rows = [
  {
    id: "a",
    title: "Task",
    start: "2027-07-10T13:00:00Z",
    end: "2027-07-10T13:55:00Z",
  },
  {
    id: "b",
    title: "Work",
    start: "2027-07-10T15:00:00Z",
    end: "2027-07-10T15:15:00Z",
  },
];
const zone = "Europe/Lisbon";
const temporary = async (fn) => {
  const old = {
    HOME: process.env.HOME,
    OPENCLAW_STATE_DIR: process.env.OPENCLAW_STATE_DIR,
  };
  const home = mkdtempSync(join(tmpdir(), "overlap-"));
  try {
    process.env.HOME = home;
    process.env.OPENCLAW_STATE_DIR = join(home, "state");
    mkdirSync(process.env.OPENCLAW_STATE_DIR);
    await fn();
  } finally {
    for (const [k, v] of Object.entries(old)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    rmSync(home, { recursive: true, force: true });
  }
};
const at = (t) => ({ id: "a", start: "2027-07-10T" + t });
test("private calendar is required and the calendar list is unchanged", () =>
  temporary(async () => {
    const read = { ok: true, events: rows };
    assert.equal(
      (await guarded.move(at("10:00Z"), zone, assert.fail)).ok,
      false,
    );
    assert.deepEqual(guarded.view(read, zone), original.view(read, zone));
  }));
test("interval checks include duration, normalize offsets, allow edge contact and preserve valid replies", () =>
  temporary(async () => {
    guarded.view({ ok: true, events: rows }, zone);
    for (const s of [
      "14:06Z",
      "15:00Z",
      "15:14:59Z",
      "10:30-04:00",
      "16:05+01:00",
    ]) {
      const answer = await guarded.move(at(s), zone, () =>
        assert.fail("leaked write"),
      );
      assert.equal(answer.status, "CONFLICT");
    }
    for (const s of ["14:05Z", "16:15+01:00", "13:25Z"]) {
      const record = at(s);
      const result = {
        ok: true,
        event: {
          ...rows[0],
          start: record.start,
          end: new Date(Date.parse(record.start) + 55 * 60000).toISOString(),
        },
      };
      const commit = (args) => {
        assert.deepEqual(args, record);
        return result;
      };
      assert.deepEqual(
        await guarded.move(record, zone, commit),
        await original.move(record, zone, commit),
      );
    }
    assert.equal(
      (
        await guarded.move(
          { id: "b", start: "2027-07-10T14:10Z" },
          zone,
          assert.fail,
        )
      ).status,
      "CONFLICT",
    );
  }));
