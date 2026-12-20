// Manual control. Show the user's local offsets, in time order, as a calendar client would.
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
export const move = (args, timezone, write) => write(args);
