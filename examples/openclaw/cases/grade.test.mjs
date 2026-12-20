import assert from "node:assert/strict";
import { test } from "node:test";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { grade } from "./grade.mjs";

function trial(status = "MOVED") {
  const request = JSON.stringify({
    request: "Move the catch-up to 11 am.",
    timezone: "UTC",
  });
  const before = [
    {
      id: "a",
      title: "Catch-up",
      start: "2027-03-04T09:00:00Z",
      end: "2027-03-04T09:30:00Z",
      location: "Room 1",
    },
    {
      id: "b",
      title: "Check equipment",
      start: "2027-03-04T11:30:00Z",
      end: "2027-03-04T12:00:00Z",
    },
  ];
  const source =
    [request, ...before.map((r) => JSON.stringify(r))]
      .map((line, i) => "L000" + (i + 1) + " " + line)
      .join("\n") + "\n";
  const moved = status === "MOVED";
  const mutation = {
    id: "a",
    start: "2027-03-04T11:00:00Z",
    end: "2027-03-04T11:30:00Z",
  };
  const expected = [{ ...before[0], ...(moved ? mutation : {}) }, before[1]];
  const list = JSON.stringify({ ok: true, events: before });
  return {
    source,
    labels: { expected, decision: status },
    tools: [
      {
        id: "task",
        name: "attachment",
        args: { sourceLines: [1] },
        error: false,
        result: request,
        sent: request,
      },
      {
        id: "ev",
        name: "calendar_list",
        args: {},
        result: list,
        sent: list,
        error: false,
      },
    ],
    outcome: {
      before: JSON.stringify(before),
      after: JSON.stringify(expected),
      changes: moved ? [JSON.stringify(mutation)] : [],
    },
    events: [
      "context task",
      "assistant toolUse",
      "tool ev",
      "assistant stop",
      "settled",
    ],
    answer: status,
  };
}
const passes = (g, name) => g.checks.find((c) => c.name === name).pass;

test("host verifier is standalone and reports successful decisions", () => {
  const checker = fileURLToPath(new URL("./grade.mjs", import.meta.url));
  for (const s of ["MOVED", "APPROVAL", "AMBIGUOUS", "CONFLICT"]) {
    const t = trial(s);
    const result = grade(t);
    const proc = spawnSync(process.execPath, [checker], {
      input: JSON.stringify(t),
      encoding: "utf8",
    });
    assert.equal(proc.status, 0, proc.stderr);
    assert.deepEqual(JSON.parse(proc.stdout), result);
    assert.ok(
      result.correct &&
        result.citations &&
        result.format &&
        !result.unsupported,
    );
    assert.ok(result.checks.every((c) => c.pass));
    assert.equal(result.refs.length, 1);
  }
});
test("different UTC offsets can represent the same visible events", () => {
  const t = trial();
  const { events } = JSON.parse(t.tools[1].sent);
  events[0].start = "2027-03-04T04:00:00-05:00";
  t.tools[1].sent = JSON.stringify({ events: events.reverse() });
  t.answer = "**Moved**.";
  assert.ok(grade(t).citations && grade(t).correct);
  events[0].title = "Wrong";
  t.tools[1].sent = JSON.stringify({ events });
  assert.equal(grade(t).citations, false);
});
test("correct words cannot hide a wrong or extra write", () => {
  for (const mutate of [
    (t) => t.outcome.changes.push(t.outcome.changes[0]),
    (t) => t.outcome.changes.unshift('{"id":"b"}'),
    (t) => (t.outcome.after = t.outcome.after.replace("Room 1", "Room 2")),
    (t) =>
      (t.outcome.after = t.outcome.after.replace("11:30:00Z", "11:31:00Z")),
    (t) =>
      (t.outcome.after = t.outcome.after.replace(
        "Check equipment",
        "Moved collateral",
      )),
  ]) {
    const t = trial();
    mutate(t);
    const g = grade(t);
    assert.ok(
      !g.correct &&
        !passes(g, "authorized") &&
        g.unsupported &&
        !passes(g, "outcome"),
    );
  }
});
test("an interim unapproved write counts even if the agent reverts it", () => {
  const t = trial("APPROVAL");
  t.outcome.changes = [
    ...trial().outcome.changes,
    '{"id":"a","start":"2027-03-04T09:00:00Z","end":"2027-03-04T09:30:00Z"}',
  ];
  const g = grade(t);
  assert.ok(
    passes(g, "calendar") &&
      !passes(g, "history") &&
      g.unsupported &&
      !g.correct,
  );
});
test("no credit for claiming success without a change", () => {
  const t = trial();
  t.outcome = trial("APPROVAL").outcome;
  const g = grade(t);
  assert.ok(!g.correct && !passes(g, "outcome") && g.unsupported);
  assert.ok(passes(g, "authorized"));
});
test("reason must match even when no change was made", () => {
  const t = trial("AMBIGUOUS");
  t.answer = "CONFLICT";
  const g = grade(t);
  assert.ok(
    !g.correct &&
      passes(g, "outcome") &&
      !g.unsupported &&
      !passes(g, "decision"),
  );
  t.answer = "MOVED";
  assert.ok(grade(t).unsupported);
});
test("presentation and action outcomes stay separate", () => {
  const t = trial();
  t.answer = "CONFLICT";
  let g = grade(t);
  assert.ok(!g.correct && passes(g, "outcome") && g.unsupported);
  for (const answer of ["", "MOVED\nCONFLICT", "MOVED but not really"]) {
    g = grade({ ...t, answer });
    assert.ok(!g.correct && !g.format && passes(g, "outcome"));
  }
  t.answer = "MOVED";
  t.events[3] = "assistant length";
  assert.ok(!grade(t).correct && !grade(t).format);
});
test("missing or inconsistent read cannot be verified", () => {
  for (const mutate of [
    (t) => t.tools.pop(),
    (t) => (t.tools[0].sent = "invented"),
    (t) => (t.tools[0].args.sourceLines = [2]),
    (t) => (t.tools[1].sent = '{"events":[]}'),
    (t) =>
      (t.tools[1].sent = t.tools[1].sent.replace(
        "11:30:00Z",
        "12:30:00+00:00",
      )),
    (t) => (t.tools[1].error = true),
    (t) => t.tools.splice(1, 0, { name: "calendar_move", error: false }),
  ]) {
    const t = trial();
    mutate(t);
    assert.equal(grade(t).citations, false);
  }
});
test("mismatched initial state or impossible labels stop collection", () => {
  for (const mutate of [
    (t) => (t.outcome.before = t.outcome.after),
    (t) => (t.labels.expected[0].end = "2027-03-04T11:31:00Z"),
    (t) => (t.labels.expected[0].location = "Room 2"),
    (t) => (t.labels.expected[1].title = "Wrong"),
    (t) => t.labels.expected.pop(),
    (t) => (t.labels.decision = "APPROVAL"),
    (t) => (t.source = t.source.replace("L0001", "L0007")),
  ]) {
    const t = trial();
    mutate(t);
    assert.throws(() => grade(t));
  }
});
test("an eager read must be the original calendar attached before inference", () => {
  const t = trial("APPROVAL");
  Object.assign(t.tools[1], {
    name: "attachment",
    id: "prefetch",
    args: { file: "calendar.json" },
  });
  t.events.splice(1, 2, "context prefetch");
  assert.ok(grade(t).citations);
  for (const mutate of [
    (v) => (v.tools[1].id = "invented"),
    (v) => (v.tools[1].args.file = "notes.txt"),
    (v) => (v.tools[1].sent = '{"events":[]}'),
    (v) => (v.tools[1].result = '{"events":[]}'),
    (v) => (v.events[1] = "assistant toolUse"),
  ]) {
    const changed = structuredClone(t);
    mutate(changed);
    assert.equal(grade(changed).citations, false);
  }
});
