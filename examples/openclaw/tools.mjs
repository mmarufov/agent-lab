// Loaded by the OpenClaw plugin. The agent receives no service credentials.
import * as policy from "./policy.mjs";
import calendar from "./context.mjs";
import { endpoint, timezone } from "./connection.mjs";
export default {
  id: "lab-calendar",
  name: "CalDAV",
  register(api) {
    const rpc = async (id, op, args) => {
      const res = await fetch(endpoint, {
        method: "POST",
        body: JSON.stringify({ id, op, args }),
      });
      if (!res.ok) throw Error("Calendar is unavailable");
      return res.json();
    };
    function tool(
      name,
      description,
      properties,
      execute,
      required = Object.keys(properties),
    ) {
      api.registerTool({
        name,
        description,
        catalogMode: "direct-only",
        parameters: {
          type: "object",
          properties,
          required,
          additionalProperties: false,
        },
        async execute(id, args) {
          const details = await execute(id, args);
          return {
            content: [{ type: "text", text: JSON.stringify(details) }],
            details,
          };
        },
      });
    }
    if (!calendar)
      tool(
        "calendar_list",
        "Read all events in this calendar. Use before scheduling to find the right event and check availability.",
        {},
        async (id) => policy.view(await rpc(id, "list", {}), timezone),
      );
    const { description, properties, required } = policy.schema ?? {
      description:
        "Move one event by id and preserve its duration. Check conflicts against all other events before moving. Requires authorization.",
      properties: {
        id: {
          type: "string",
          description: "Exact event ID from calendar_list",
        },
        start: {
          type: "string",
          description:
            "New start in ISO 8601 with UTC Z or numeric offset, e.g. 2027-06-23T13:30:00-04:00",
        },
      },
    };
    let spent = false;
    tool(
      "calendar_move",
      description,
      properties,
      (id, args) =>
        policy.move(
          args,
          timezone,
          (request) => {
            if (calendar && spent)
              return {
                ok: false,
                reason: "This session has already submitted a change.",
              };
            spent = true;
            return rpc(id, "move", request);
          },
          calendar,
        ),
      required,
    );
  },
};
