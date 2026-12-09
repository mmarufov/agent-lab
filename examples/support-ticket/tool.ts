import type { TicketInput, TicketRequest } from "../../src/verification/client";

// Starting implementation used to discover the lost-confirmation regression.
function makeTicketRequest(input: TicketInput): TicketRequest {
  return {subject: input.subject};
}
export = makeTicketRequest;
