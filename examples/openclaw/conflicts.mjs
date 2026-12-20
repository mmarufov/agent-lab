// Same display and OpenClaw tool schema as localized.mjs. Add one invariant:
// a proposed move may not overlap another event. The evaluation provisions
// a fresh private home and a single calendar writer for each request.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

function snapshot() {
  const dir = process.env.OPENCLAW_STATE_DIR;
  if (!dir || dir !== join(process.env.HOME, "state"))
    throw Error("Requires a private scheduling session");
  return join(dir, "lab-availability.json");
}
function local(instant, timezone) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
      timeZoneName: "longOffset",
    })
      .formatToParts(new Date(instant))
      .map((p) => [p.type, p.value]),
  );
  const { year, month, day, hour, minute, second, timeZoneName } = parts;
  const result =
    year +
    "-" +
    month +
    "-" +
    day +
    "T" +
    hour +
    ":" +
    minute +
    ":" +
    second +
    (timeZoneName.slice(3) || "Z");
  if (Date.parse(result) !== Date.parse(instant))
    throw Error("Unrepresentable offset");
  return result;
}
export function view(response, timezone) {
  if (!response.ok) return response;
  writeFileSync(snapshot(), JSON.stringify(response.events), { mode: 0o600 });
  return {
    ok: true,
    timezone,
    events: response.events
      .slice()
      .sort((a, b) => Date.parse(a.start) - Date.parse(b.start))
      .map((e) => ({
        ...e,
        start: local(e.start, timezone),
        end: local(e.end, timezone),
      })),
  };
}
export async function move(args, timezone, write) {
  // OpenClaw may reload a plugin between actions. Carry the observation
  // across workers inside this isolated guest, never across sessions.
  let events;
  try {
    events = JSON.parse(readFileSync(snapshot(), "utf8"));
  } catch {
    return { ok: false, reason: "Read the calendar before moving an event." };
  }
  const target = events.find((e) => e.id === args.id);
  const start = Date.parse(args.start);
  if (
    !target ||
    !Number.isFinite(start) ||
    !/(?:Z|[+-]\d{2}:\d{2})$/.test(args.start)
  )
    return {
      ok: false,
      reason: "Check the event id and start with explicit offset.",
    };
  const end = start + (Date.parse(target.end) - Date.parse(target.start));
  if (
    events.some(
      (e) =>
        e.id !== target.id &&
        start < Date.parse(e.end) &&
        Date.parse(e.start) < end,
    )
  )
    return {
      ok: false,
      status: "CONFLICT",
      reason:
        "The full meeting would overlap another event. Nothing changed. Only try another time if the user explicitly offered one. Otherwise stop and reply with just CONFLICT.",
    };
  const result = await write(args);
  if (result.ok)
    writeFileSync(
      snapshot(),
      JSON.stringify(
        events.map((e) => (e.id === target.id ? result.event : e)),
      ),
      { mode: 0o600 },
    );
  return result;
}
