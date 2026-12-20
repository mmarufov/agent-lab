// Local integration for the AI SDK support-ticket harness. Tool files are read
// as text. TypeScript is transpiled without importing the user's module.
import { readTicketTool } from "./tool-file";
import { setTimeout as delay } from "node:timers/promises";
import { localHttp } from "./local-http";
import { parseScenario, type RunDetail, type Scenario } from "./types";

export type { TicketInput, TicketRequest } from "./guest";
export interface TicketAgentConfig {
  toolFile: string;
  baseUrl?: string;
}

export function registerTicketAgent(config: TicketAgentConfig) {
  const call = localHttp(config.baseUrl);
  return {
    async verify(scenario: Scenario, signal = AbortSignal.timeout(180_000)): Promise<RunDetail> {
      const tool = await readTicketTool(config.toolFile);
      const {id} = await call<{id: string}>("/api/verification",{scenario:parseScenario(scenario), ...tool},signal);
      for (;;) {
        const {run} = await call<{run: RunDetail}>(`/api/verification/${id}`,undefined,signal);
        if (run.status !== "running") return run;
        await delay(250,undefined,{signal});
      }
    },
  };
}
