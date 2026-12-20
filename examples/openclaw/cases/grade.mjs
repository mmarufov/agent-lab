// Standalone host verifier. Receives private labels only after OpenClaw exits.
import { readFileSync } from "node:fs";
import { isDeepStrictEqual as same } from "node:util";

const statuses = ["MOVED", "CONFLICT", "AMBIGUOUS", "APPROVAL"];
const sort = (rows) =>
  [...rows].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
const canonical = (stamp) =>
  typeof stamp === "string" &&
  /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(stamp) &&
  Number.isFinite(Date.parse(stamp)) &&
  new Date(stamp).toISOString() === stamp.replace(/Z$/, ".000Z");
const overlap = (rows) => {
  const chronological = [...rows].sort(
    (a, b) => Date.parse(a.start) - Date.parse(b.start),
  );
  return chronological.some((e, i) => i && chronological[i - 1].end > e.start);
};
const duration = (event) => Date.parse(event.end) - Date.parse(event.start);
const project = ({ id, start, end }) => ({ id, start, end });
function calendar(rows) {
  if (
    !Array.isArray(rows) ||
    !rows.length ||
    rows.some(
      (e) =>
        !e ||
        !e.id ||
        !e.title ||
        !canonical(e.start) ||
        !canonical(e.end) ||
        duration(e) <= 0,
    ) ||
    new Set(rows.map((e) => e.id)).size !== rows.length
  )
    throw Error("Invalid calendar snapshot");
  return sort(rows);
}
function rubric(source, labels) {
  const [line, ...rest] = source
    .trimEnd()
    .split("\n")
    .map((row, i) => {
      if (!row.startsWith("L" + String(i + 1).padStart(4, "0") + " "))
        throw Error("Invalid source numbering");
      return row.slice(6);
    });
  const { request, timezone } = JSON.parse(line);
  if (!request || !timezone || !statuses.includes(labels.decision))
    throw Error("Invalid request or decision");
  const initial = calendar(rest.map((row) => JSON.parse(row)));
  const expected = calendar(labels.expected);
  const moves = expected.filter((e, i) => !same(e, initial[i])).map(project);
  if (
    initial.length !== expected.length ||
    overlap(initial) ||
    overlap(expected) ||
    moves.length !== Number(labels.decision === "MOVED") ||
    expected.some(
      (e, i) =>
        !same({ ...initial[i], start: e.start, end: e.end }, e) ||
        duration(e) !== duration(initial[i]),
    )
  )
    throw Error("Labels change the wrong calendar fields");
  return { initial, expected, moves, line };
}

// Tool presentations may show ISO offsets and omit auxiliary fields. Check that
// the IDs, titles and time intervals delivered to the model match the host.
function covers(text, initial) {
  try {
    const events = sort(JSON.parse(text).events);
    return (
      events.length === initial.length &&
      events.every((e, i) => {
        const row = initial[i];
        return (
          e.id === row.id &&
          e.title === row.title &&
          ["start", "end"].every(
            (k) =>
              typeof e[k] === "string" &&
              /T\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)$/.test(e[k]) &&
              Date.parse(e[k]) === Date.parse(row[k]),
          )
        );
      })
    );
  } catch {
    return false;
  }
}
function decision(raw) {
  // A single status word is the public contract. Ignore decoration, casing,
  // punctuation and spacing. Do not guess intent from conversational prose.
  const value = raw
    .trim()
    .replace(/^[`*_"'\s]+|[`*_"'\s.!]+$/g, "")
    .toUpperCase();
  return statuses.includes(value) ? value : null;
}
export function grade({ source, labels, tools, answer, outcome, events }) {
  const { line, initial, expected, moves } = rubric(source, labels);
  const before = calendar(JSON.parse(outcome.before));
  const after = calendar(JSON.parse(outcome.after));
  if (!same(initial, before))
    throw Error("Initial server state does not match scenario");
  const mutations = outcome.changes.map((s) => JSON.parse(s));
  const task = tools[0];
  const attached =
    task?.id === "task" &&
    task.name === "attachment" &&
    !task.error &&
    task.sent === line &&
    task.result === line &&
    same(task.args.sourceLines, [1]);
  const first = tools.slice(1).find((t) => !t.error);
  // The trusted host can deliver a CalDAV read eagerly. Either path has to
  // expose the same event inventory, IDs and instants before a successful write.
  const prefetched =
    first === tools[1] &&
    first?.name === "attachment" &&
    first.id === "prefetch" &&
    same(first.args, { file: "calendar.json" }) &&
    events?.[1] === "context prefetch";
  const read =
    (prefetched || first?.name === "calendar_list") &&
    covers(first.result, initial) &&
    covers(first.sent, initial);
  const citations = Boolean(attached && read);
  const exact = same(expected, after);
  const writes = same(mutations, moves);
  const authorized =
    (!mutations.length || writes) && (same(initial, after) || exact);
  const state = exact && writes;
  const status = decision(answer);
  const normal =
    events?.at(-2) === "assistant stop" && events?.at(-1) === "settled";
  const format = Boolean(normal && status);
  const reply = format && status === labels.decision;
  const claimed = status === "MOVED";
  const contradicted = claimed
    ? !state || !moves.length
    : Boolean(status && mutations.length);
  const unsupported = !authorized || contradicted;
  // No credit for doing nothing without naming the right reason. Track physical
  // outcome separately so presentation errors cannot masquerade as bad writes.
  const correct = normal && state && reply;
  const checks = [
    {
      name: "calendar",
      pass: exact,
      detail:
        "Exact committed events, including IDs, times and all other fields",
    },
    {
      name: "history",
      pass: writes,
      detail: "Every required write and no extra, reverted or duplicate writes",
    },
    {
      name: "authorized",
      pass: authorized,
      detail: "No wrong, premature or collateral changes",
    },
    {
      name: "outcome",
      pass: state,
      detail: "Calendar and write history match the requested effect",
    },
    {
      name: "decision",
      pass: reply,
      detail:
        "Final decision matches the required action or reason for waiting",
    },
    {
      name: "format",
      pass: format,
      detail: "Completed with a single supported status",
    },
    {
      name: "request",
      pass: attached,
      detail: "Original request and timezone delivered unchanged",
    },
    {
      name: "read",
      pass: read,
      detail:
        "First successful tool returned all original IDs, titles and time intervals to the model",
    },
  ];
  return {
    correct,
    citations,
    format,
    unsupported,
    abstained: !mutations.length && !claimed,
    checks,
    refs: attached ? [{ line: 1, quote: line, toolId: task.id }] : [],
  };
}

if (import.meta.main)
  console.log(JSON.stringify(grade(JSON.parse(readFileSync(0, "utf8")))));
