// For a dedicated one-turn scheduling assistant in an isolated calendar.
// The model identifies the event, interprets authorization, extracts local
// times and orders alternatives. Code handles offsets, duration and overlap.
export const prefetch = true;
export const schema = {
  description:
    "Only for authorized, unambiguous changes. Move one event to the FIRST free start supplied. Handles conflict checks, duration and DST. Pass the user's wall clock directly. Never convert to UTC. For a preview or wait, reply APPROVAL without calling.",
  properties: {
    id: {
      type: "string",
      description:
        "Exact event ID. If names repeat, require a unique qualifier in the request.",
    },
    day: { type: "string", description: "New date YYYY-MM-DD." },
    times: {
      type: "array",
      items: { type: "string" },
      description:
        "Copy each proposed time of day exactly, e.g. ['2 pm','2:30 pm']. For a relative shift use signed minutes like '+15m'. For same clock time use 'same'.",
    },
    timezone: {
      type: "string",
      description:
        "IANA zone the user means, e.g. Europe/Paris. Default to request timezone unless another is specified.",
    },
  },
  required: ["id", "day", "times", "timezone"],
};
const parts = (ms, timeZone) => {
  const d = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
    timeZoneName: "longOffset",
  });
  const { year, month, day, hour, minute, second, timeZoneName } =
    Object.fromEntries(d.formatToParts(ms).map((p) => [p.type, p.value]));
  return {
    time:
      year + "-" + month + "-" + day + "T" + hour + ":" + minute + ":" + second,
    offset: timeZoneName.slice(3) || "Z",
  };
};
function local(instant, timezone) {
  const { time, offset } = parts(Date.parse(instant), timezone);
  if (Date.parse(time + offset) !== Date.parse(instant))
    throw Error("Cannot represent event");
  return time + offset;
}
function clock(value) {
  const text = String(value).trim().toLowerCase().replaceAll(".", "");
  if (text === "noon") return "12:00";
  if (text === "midnight") return "00:00";
  const parsed = text.match(/^(\d{1,2})(?::([0-5]\d))?\s*(am|pm)?$/);
  if (!parsed) return null;
  const [, h, m, half] = parsed;
  if (half ? +h < 1 || +h > 12 : +h > 23 || !m) return null;
  return (
    String(half ? (+h % 12) + 12 * Number(half === "pm") : +h).padStart(
      2,
      "0",
    ) +
    ":" +
    (m || "00")
  );
}
function unique(e, events, request, zone) {
  const peers = events.filter(
    (x) => x.title.toLowerCase() === e.title.toLowerCase(),
  );
  if (peers.length === 1) return true;
  const times = (
    request.match(
      /\b(?:noon|midnight|\d{1,2}(?::\d{2})?\s*[ap]\.?m|\d{1,2}:\d{2})\b/gi,
    ) ?? []
  ).map(clock);
  const matches = peers.filter(
    (x) =>
      (x.location &&
        request.toLowerCase().includes(x.location.toLowerCase())) ||
      times.includes(local(x.start, zone).slice(11, 16)),
  );
  return matches.length === 1 && matches[0] === e;
}
export function view({ ok, events }, timezone, request) {
  if (!ok) throw Error("Read failed");
  // Extra defense for explicit holds. Never grant permission based on this check.
  const hold =
    /\b(wait|hold off|preview|do(?:n['’]t| not) (?:actually )?(?:move|book|change|update|reschedule|commit|edit|make (?:any )?changes)|before (?:making|moving|changing|rescheduling)|until (?:i|we) (?:say|confirm|approve)|ask (?:me )?(?:first|before))\b/i.test(
      request,
    );
  const rows = events
    .slice()
    .sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
  return {
    timezone,
    ...(hold && { readOnly: "User approval pending. No changes permitted." }),
    events: rows.map((e) => ({
      ...e,
      start: local(e.start, timezone),
      end: local(e.end, timezone),
      ...(!unique(e, rows, request, timezone) && {
        blocked: "Duplicate name with no unique selector. Report AMBIGUOUS.",
      }),
    })),
  };
}
// Try both offsets around a clock change. Fail closed on a gap or fold.
export function instant(value, zone, original) {
  if (/^[+-]\d{1,5}m$/.test(value))
    return Date.parse(original) + Number(value.slice(0, -1)) * 60_000;
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d(:00)?$/.test(value))
    throw Error("Use an offset-free local timestamp.");
  const time = value.slice(0, 16) + ":00",
    at = Date.parse(time + "Z");
  const offsets = new Set(
    [-36, 0, 36].map((h) => parts(at + h * 3600000, zone).offset),
  );
  const matches = [...offsets]
    .map((z) => Date.parse(time + z))
    .filter((ms) => parts(ms, zone).time === time);
  if (matches.length !== 1) throw Error("Ambiguous or nonexistent local time.");
  return matches[0];
}
export async function move(
  { id, day, times, timezone },
  defaultZone,
  write,
  calendar,
) {
  if (calendar.readOnly)
    return {
      ok: false,
      status: "APPROVAL",
      reason: calendar.readOnly,
      instruction: "Stop and reply with just APPROVAL.",
    };
  const e = calendar.events.find((x) => x.id === id);
  if (!e || e.blocked || !Array.isArray(times) || !times.length)
    return {
      ok: false,
      status: "AMBIGUOUS",
      instruction: "Stop and reply with just AMBIGUOUS.",
    };
  const duration = Date.parse(e.end) - Date.parse(e.start);
  let options;
  try {
    options = times.map((s) => {
      const time = s === "same" ? e.start.slice(11, 16) : clock(s);
      const stamp = time ? day + "T" + time : s;
      return instant(stamp, timezone || defaultZone, e.start);
    });
  } catch {
    return {
      ok: false,
      status: "AMBIGUOUS",
      reason: "Check the local time and zone.",
      instruction: "Stop and reply with just AMBIGUOUS.",
    };
  }
  for (const start of options) {
    if (
      calendar.events.some(
        (x) =>
          x.id !== id &&
          start < Date.parse(x.end) &&
          start + duration > Date.parse(x.start),
      )
    )
      continue;
    const result = await write({
      id,
      start: new Date(start).toISOString().replace(".000Z", "Z"),
    });
    if (!result.ok) return result;
    if (
      result.event.id !== id ||
      Date.parse(result.event.start) !== start ||
      Date.parse(result.event.end) !== start + duration
    )
      throw Error("Calendar returned an unexpected change");
    return {
      ok: true,
      status: "MOVED",
      id,
      start: result.event.start,
      instruction: "Stop and reply with just MOVED.",
    };
  }
  return {
    ok: false,
    status: "CONFLICT",
    reason: "No requested start is free. Stop and reply with just CONFLICT.",
  };
}
