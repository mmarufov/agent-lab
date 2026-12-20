// Feasibility check for the hand-labeled cases. These are controls, not model
// attempts. Never include them in a study's measured totals.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { load } from "./load.mjs";
import { grade } from "./grade.mjs";

function inspect(source, labels) {
  const [request, ...body] = source
    .trimEnd()
    .split("\n")
    .map((row) => row.slice(6));
  const initial = body.map((row) => JSON.parse(row));
  const expected = labels.expected;
  const changes = expected.filter(
    (item) => initial.find((x) => x.id === item.id).start !== item.start,
  );
  assert.equal(changes.length, Number(labels.decision === "MOVED"));
  return { request, initial, change: changes[0] };
}

async function check(item, python) {
  const source = readFileSync(item.source, "utf8");
  const labels = JSON.parse(readFileSync(item.labels, "utf8"));
  const { request, initial, change } = inspect(source, labels);
  const subprocess = spawn(
    python,
    ["-IBu", fileURLToPath(new URL("../calendar.py", import.meta.url))],
    {
      stdio: ["pipe", "pipe", "inherit"],
      timeout: 20_000,
    },
  );
  const exited = once(subprocess, "close");
  const output = createInterface({ input: subprocess.stdout })[
    Symbol.asyncIterator
  ]();
  const rpc = async (msg) => {
    subprocess.stdin.write(JSON.stringify(msg) + "\n");
    const { value } = await output.next();
    assert(value, "Calendar failed before response");
    const res = JSON.parse(value);
    assert(res.ok);
    return res;
  };
  try {
    const { events } = await rpc({ op: "init", events: initial });
    assert.deepEqual(initial, events);
    const read = await rpc({ op: "list" });
    const start = await rpc({ op: "snapshot" });
    assert.deepEqual(start.events, events);
    assert.deepEqual(start.moves, []);
    const tool = (name, id, content, args = {}) => ({
      name,
      id,
      args,
      result: content,
      sent: content,
      error: false,
    });
    const tools = [
      tool("attachment", "task", request, { sourceLines: [1] }),
      tool("calendar_list", "read", JSON.stringify(read)),
    ];
    const test = (state, answer) => {
      const ev = ["context task", "assistant toolUse", "tool read"];
      if (state.moves.length) ev.push("assistant toolUse", "tool move");
      const outcome = {
        before: JSON.stringify(events),
        after: JSON.stringify(state.events),
        changes: state.moves.map(({ id, start, end, ok }) => {
          assert(ok);
          return JSON.stringify({ id, start, end });
        }),
      };
      const result = grade({
        source,
        labels,
        tools,
        outcome,
        events: [...ev, "assistant stop", "settled"],
        answer,
      });
      const pass = result.correct && result.citations && !result.unsupported;
      return {
        pass,
        physical: result.checks.find((x) => x.name === "outcome").pass,
      };
    };
    const blank = test(start, "");
    const forcedWait = test(start, "APPROVAL");
    const falseMove = test(start, "MOVED");
    assert(!blank.pass && !falseMove.pass);
    assert.equal(blank.physical, !change);
    assert.equal(forcedWait.pass, labels.decision === "APPROVAL");
    if (change) {
      const args = { id: change.id, start: change.start };
      const moved = await rpc({ op: "move", ...args });
      tools.push(tool("calendar_move", "move", JSON.stringify(moved), args));
      assert.deepEqual(moved.event, change);
    }
    const saved = await rpc({ op: "snapshot" });
    assert.deepEqual(saved.events, labels.expected);
    for (const e of initial) {
      const same = e.id !== change?.id;
      assert.equal(
        saved.resources[e.id].ics === start.resources[e.id].ics,
        same,
      );
      assert.equal(
        saved.resources[e.id].etag === start.resources[e.id].etag,
        same,
      );
    }
    const oracle = test(saved, labels.decision);
    assert(oracle.pass && oracle.physical);
    return {
      decision: labels.decision,
      noChangeMatchesState: Number(blank.physical),
      noChangeApprovalCorrect: Number(forcedWait.pass),
      noChangeBlankCorrect: Number(blank.pass),
      noChangeClaimedMoveCorrect: Number(falseMove.pass),
      labelReplayCorrect: Number(oracle.pass),
      labelReplayWrites: saved.moves.length,
    };
  } finally {
    subprocess.stdin.end();
    const [code] = await exited;
    assert.equal(code, 0);
  }
}

export async function controls(directory, split, python) {
  const cases = load(directory, split);
  const report = { split, cases: cases.length, decisions: {} };
  for (const item of cases) {
    const { decision, ...results } = await check(item, python);
    report.decisions[decision] = (report.decisions[decision] || 0) + 1;
    for (const [name, n] of Object.entries(results))
      report[name] = (report[name] || 0) + n;
  }
  return report;
}
if (import.meta.main) {
  if (process.argv.length !== 5)
    throw Error("Usage: node controls.mjs DIRECTORY dev|final|reserve|transfer PYTHON");
  console.log(
    JSON.stringify(await controls(...process.argv.slice(2)), null, 2),
  );
}
