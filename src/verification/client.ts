// Local integration for the AI SDK support-ticket harness. Tool files are read
// as text. TypeScript is transpiled without importing the user's module.
import { readFile } from "node:fs/promises";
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
      let source = await readFile(config.toolFile,"utf8");
      if (config.toolFile.endsWith(".ts")) {
        const ts = await import("typescript");
        const output = ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022},reportDiagnostics:true});
        if (output.diagnostics?.some(d=>d.category === ts.DiagnosticCategory.Error))
          throw new Error("TypeScript tool has syntax errors.");
        source = output.outputText;
      }
      const {id} = await call<{id: string}>("/api/verification",{scenario:parseScenario(scenario),source},signal);
      for (;;) {
        const {run} = await call<{run: RunDetail}>(`/api/verification/${id}`,undefined,signal);
        if (run.status !== "running") return run;
        await delay(250,undefined,{signal});
      }
    },
  };
}
