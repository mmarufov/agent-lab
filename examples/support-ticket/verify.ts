import { registerTicketAgent } from "../../src/verification/client";
import { defaultScenario } from "../../src/verification/types";

const agent = registerTicketAgent({toolFile:"examples/support-ticket/tool.ts"});
agent.verify(defaultScenario()).then(run => {
  console.log(run.status, run.tickets.map(ticket => ticket.id));
  process.exitCode = run.status === "passed" ? 0 : run.status === "failed" ? 1 : 2;
}).catch(error => { console.error(error.message); process.exitCode = 2; });
