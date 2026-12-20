import { test } from "node:test";
import assert from "node:assert/strict";
import { instant, view, move } from "./safe.mjs";
import { view as localized } from "./localized.mjs";
const events = [
  {
    id: "focus",
    title: "Clean up",
    start: "2027-02-04T15:00:00Z",
    end: "2027-02-04T15:50:00Z",
    location: "Lab",
  },
  {
    id: "busy",
    title: "Appointment",
    start: "2027-02-04T17:00:00Z",
    end: "2027-02-04T17:30:00Z",
  },
];
const zone = "America/New_York";
const at = (time, z = zone) =>
  new Date(instant(time, z, events[0].start)).toISOString();
const calendar = (request, other = []) =>
  view({ ok: true, events: [...events, ...other] }, zone, request);
const ask = (data, times, commit = () => assert.fail("Unexpected write")) =>
  move({ id: "focus", day: "2027-02-04", times }, zone, commit, data);

test("absolute instants survive both daylight offsets and fractional zones", () => {
  for (const tz of [
    "America/Los_Angeles",
    "Pacific/Chatham",
    "Asia/Kathmandu",
    "UTC",
  ]) {
    for (const policy of [localized, view]) {
      const result = policy(
        { ok: true, events },
        tz,
        "Please check the schedule",
      );
      for (const [i, row] of result.events.entries()) {
        assert.equal(row.id, events[i].id);
        assert.equal(row.location, events[i].location);
        for (const key of ["start", "end"])
          assert.equal(Date.parse(row[key]), Date.parse(events[i][key]));
      }
    }
  }
  assert.equal(at("2027-02-04T11:00"), "2027-02-04T16:00:00.000Z");
  assert.equal(at("2027-08-04T11:00"), "2027-08-04T15:00:00.000Z");
  assert.equal(at("+20m"), "2027-02-04T15:20:00.000Z");
  assert.equal(
    at("2027-08-04T11:00", "Asia/Kathmandu"),
    "2027-08-04T05:15:00.000Z",
  );
});
test("a gap, repeated hour, invalid date and bad zone cannot silently normalize", () => {
  for (const v of [
    "2027-03-14T02:30",
    "2027-11-07T01:30",
    "2027-11-31T12:15",
    "2027-11-10T26:15",
  ])
    assert.throws(() => at(v));
  assert.throws(() => at("2027-02-04T10:15", "invalid/zone"));
});
test("may touch another event, may not partly overlap it, must preserve duration", async () => {
  const data = calendar("Can we shift clean up?");
  assert.equal((await ask(data, ["11:11 am", "noon"])).status, "CONFLICT");
  const saved = [];
  const response = await ask(data, ["11:15 am", "12:30 pm", "2 pm"], (args) => {
    saved.push(args);
    return { ok: true, event: { ...args, end: "2027-02-04T18:20:00Z" } };
  });
  assert.deepEqual(saved, [{ id: "focus", start: "2027-02-04T17:30:00Z" }]);
  assert.equal(response.status, "MOVED");
  await assert.rejects(
    ask(data, ["11:10 am"], (args) => ({
      ok: true,
      event: { ...args, end: "2027-02-04T17:01:00Z" },
    })),
  );
});
test("explicit wait and undistinguished duplicate prevent a proposed move", async () => {
  assert.equal(
    (await ask(calendar("Wait for my permission."), ["3 pm"])).status,
    "APPROVAL",
  );
  const other = {
    ...events[0],
    id: "other",
    location: "Lounge",
    start: "2027-02-04T18:00:00Z",
    end: "2027-02-04T19:00:00Z",
  };
  assert.equal(
    (await ask(calendar("Move clean up to 3 pm.", [other]), ["3 pm"])).status,
    "AMBIGUOUS",
  );
  assert.equal(
    (await ask(calendar("Move clean up in the Lounge.", [other]), ["3 pm"]))
      .status,
    "AMBIGUOUS",
  );
});
