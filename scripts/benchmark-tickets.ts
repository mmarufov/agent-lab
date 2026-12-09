import { setTimeout as delay } from "node:timers/promises";
import { localHttp } from "../src/verification/local-http";
import { defaultScenario, type RunDetail } from "../src/verification/types";

type MeasuredRun = RunDetail & {runtimeHash: string | null};
const request = localHttp();
async function evaluate(input: unknown) {
  const {id} = await request<{id: string}>("/api/verification", input);
  const signal = AbortSignal.timeout(180_000);
  for (;;) {
    const {run} = await request<{run: MeasuredRun}>(`/api/verification/${id}`, undefined, signal);
    if (run.status !== "running") return run;
    await delay(200, undefined, {signal});
  }
}
function observation(run: MeasuredRun) {
  return {id:run.id, status:run.status, sourceHash:run.sourceHash,
    runtimeHash:run.runtimeHash, modelHash:run.modelHash, assertionHash:run.assertionHash, scenarioHash:run.scenarioHash,
    tickets:run.tickets.map(t=>t.id), durationMs:run.durationMs, attempts:run.attempts,
    faults:run.events.filter(e=>e.kind === "fault").length, error:run.error};
}
async function main() {
  const candidateId = process.argv[2];
  const count = Number(process.argv[3] ?? 20);
  if (!candidateId || !Number.isSafeInteger(count) || count < 1 || count > 100)
    throw new Error("Usage: pnpm benchmark:tickets <proposal-id> [pairs:1..100]");
  for (let index=1; index<=count; index++) {
    const baseline = await evaluate({scenario:defaultScenario()});
    const candidate = await evaluate({candidateId,baselineId:baseline.id});
    console.log(JSON.stringify({pair:index,baseline:observation(baseline),candidate:observation(candidate)}));
    if (baseline.status !== "failed" || candidate.status !== "passed") process.exitCode=1;
  }
}
void main().catch(error=>{console.error(error.message);process.exitCode=2;});
