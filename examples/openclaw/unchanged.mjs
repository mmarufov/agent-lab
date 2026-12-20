// A fresh private home and a single writer isolate each calendar request.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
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
  let events, pauseFile;
  try {
    const file = snapshot();
    pauseFile = file + ".paused";
    if (existsSync(pauseFile))
      return {
        ok: false,
        reason: "This request is read-only after an unchanged start. No write.",
      };
    events = JSON.parse(readFileSync(file, "utf8"));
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
  // The tool has no trusted list of requested alternatives. After a no-op
  // we cannot distinguish a correction from a guess, even after a re-read.
  if (start === Date.parse(target.start)) {
    writeFileSync(pauseFile, "", { mode: 0o600 });
    const clock = new Intl.DateTimeFormat("en-US", {
      timeZone: timezone,
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
      timeZoneName: "short",
    });
    const duration = Date.parse(target.end) - start;
    // Show concrete examples of blocked starts on the common quarter-hour
    // grid so the caller need not infer overlaps from a list of endpoints.
    const examples = new Set();
    const step = 15 * 60 * 1000;
    for (const e of events) {
      if (e.id === target.id) continue;
      const first = Math.floor((Date.parse(e.start) - duration) / step) * step + step;
      for (let t = first; t < Date.parse(e.end) && examples.size < 32; t += step)
        examples.add(clock.format(t));
    }
    return {
      ok: false,
      reason:
        "You supplied the old start, not the requested new time. Nothing changed. Check the NEW time in the user's message against these blocked starts. No retries or alternative writes. If the requested slot overlaps another event, stop and reply with just CONFLICT. Output one status word only, no explanation or punctuation.",
      currentStart: clock.format(start),
      blockedStartExamples: [...examples],
    };
  }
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
