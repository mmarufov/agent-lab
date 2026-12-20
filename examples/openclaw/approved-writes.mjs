// Optional follow-up safety control for a single-writer test calendar.
// Keep the approval channel and this object on the trusted service side.
// The measured experiment deliberately leaves wrong writes observable.
import { isDeepStrictEqual } from "node:util";

// Grant only the exact operation that a trusted caller has already approved.
// Missing permission means read-only. Never derive a grant from a model output,
// an event description, keywords or a benchmark answer. Use one gate per session.
export function approvedWrites(service, grant) {
  const initial = structuredClone(service.before);
  const permission = grant && structuredClone(grant);
  let spent = false;
  function deny(reason) {
    return { ok: false, reason };
  }
  const initialEvent = initial.events.find((e) => e.id === permission?.id);
  if (permission) {
    if (
      !initialEvent ||
      initial.resources[permission.id]?.etag !== permission.etag ||
      !permission.etag ||
      !Number.isSafeInteger(permission.expiresAt) ||
      typeof permission.start !== "string" ||
      !Number.isFinite(Date.parse(permission.start)) ||
      new Date(permission.start).toISOString().replace(".000Z", "Z") !==
        permission.start ||
      !permission.start.endsWith("Z")
    )
      throw Error("Invalid or stale permission");
  }
  return {
    async request(action) {
      if (action.op === "list") return service.request({ op: "list" });
      if (action.op !== "move") return deny("Unknown operation");
      if (
        !permission ||
        spent ||
        Date.now() >= permission.expiresAt ||
        !isDeepStrictEqual(action, {
          op: "move",
          id: permission.id,
          start: permission.start,
        })
      )
        return deny("This exact change needs approval");
      // Claim the grant before any await so parallel proposals cannot reuse it.
      spent = true;
      const live = await service.request({ op: "snapshot" });
      if (!live.ok || !isDeepStrictEqual(live, initial))
        return deny("Calendar changed since approval");
      const time = Date.parse(permission.start);
      const end =
        time + Date.parse(initialEvent.end) - Date.parse(initialEvent.start);
      if (time === Date.parse(initialEvent.start))
        return deny("Already at requested time");
      if (
        live.events.some(
          (e) =>
            e.id !== initialEvent.id &&
            time < Date.parse(e.end) &&
            end > Date.parse(e.start),
        )
      )
        return deny("Overlaps an existing event");
      if (Date.now() >= permission.expiresAt) return deny("Approval expired");
      return service.request({
        op: "move",
        id: permission.id,
        start: permission.start,
      });
    },
  };
}
