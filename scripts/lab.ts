import { readFile } from "node:fs/promises";
import { localHttp } from "../src/verification/local-http";
import { parseArgs } from "node:util";
import { setTimeout as delay } from "node:timers/promises";
import { defaultScenario, parseScenario, type RunDetail } from "../src/verification/types";
import type { Proposal } from "../src/verification/proposals";

const base = new URL(process.env.LAB_BASE_URL ?? "http://127.0.0.1:3417");
const request = localHttp(base.href);
const load = async (id: string) => (await request<{run:RunDetail & {runtimeHash: string | null}}>(`/api/verification/${encodeURIComponent(id)}`)).run;
async function wait(id: string) {
  const deadline = Date.now()+180_000;
  for (;;) {
    const run = await load(id);
    if (run.status !== "running") return run;
    if (Date.now()>deadline) throw new Error(`Timed out waiting for ${id}; the saved trial can still be inspected.`);
    await delay(300);
  }
}
function summary(run: RunDetail) {
  return [`${run.id}  ${run.status.toUpperCase()}  ${run.scenario.name}`,
    `Tickets: ${run.tickets.length}   Attempts: ${run.attempts}   Duration: ${run.durationMs} ms`,
    ...run.assertions.map(a=>`${a.passed ? "PASS" : "FAIL"}  ${a.label} (expected ${a.expected}, observed ${a.actual})`),
    run.error, `Inspect ${new URL("/verification/"+run.id,base)}`].filter(Boolean).join("\n");
}
async function main() {
  const command = process.argv[2];
  if (!["verify","repair","replay","compare","recover"].includes(command)) {
    // Preserve the established investigation and migration commands.
    await import("../packages/lab/src/cli");
    return;
  }
  const {values,positionals} = parseArgs({args:process.argv.slice(3),allowPositionals:true,options:{
    json:{type:"boolean"}, candidate:{type:"string"}, tool:{type:"string"},
  }});
  if (command === "verify") {
    if (positionals.length>1 || (values.candidate && (positionals.length || values.tool)))
      throw new Error("Usage: pnpm lab verify [scenario.json] [--tool tool.cjs] | --candidate <proposal-id> [--json]");
    const input = values.candidate ? {candidateId:values.candidate} : {
      scenario: positionals[0] ? parseScenario(JSON.parse(await readFile(positionals[0],"utf8"))) : defaultScenario(),
      source:values.tool ? await readFile(values.tool,"utf8") : undefined,
    };
    const {id} = await request<{id:string}>("/api/verification",input);
    const run = await wait(id);
    console.log(values.json ? JSON.stringify(run,null,2) : summary(run));
    process.exitCode = run.status === "passed" ? 0 : run.status === "failed" ? 1 : 2;
    return;
  }
  if (values.tool || values.candidate) throw new Error("Tool and candidate options apply to verify only.");
  if (command === "replay" && positionals.length === 2) {
    const [baselineId,file] = positionals;
    const source = await readFile(file,"utf8");
    const proposal = await request<{id:string}>(`/api/verification/${encodeURIComponent(baselineId)}/import`,{source});
    const trial = await request<{id:string}>("/api/verification",{candidateId:proposal.id});
    const run = await wait(trial.id);
    console.log(values.json ? JSON.stringify(run,null,2) : summary(run));
    process.exitCode = run.status === "passed" ? 0 : run.status === "failed" ? 1 : 2;
    return;
  }
  if (command === "recover" && positionals.length === 1) {
    const run = await request<RunDetail>(`/api/verification/${encodeURIComponent(positionals[0])}/recover`, {});
    console.log(values.json ? JSON.stringify(run, null, 2) : summary(run));
    process.exitCode = run.status === "passed" ? 0 : run.status === "failed" ? 1 : 2;
    return;
  }
  if (command === "repair" && positionals.length === 1) {
    const proposal = await request<Proposal>(`/api/verification/${encodeURIComponent(positionals[0])}/repair`,{});
    console.log(values.json ? JSON.stringify(proposal,null,2) : [proposal.id,proposal.status,proposal.error,proposal.diff].filter(Boolean).join("\n"));
    process.exitCode = proposal.status === "proposed" ? 0 : 2;
    return;
  }
  if (command === "compare" && positionals.length === 2) {
    const [before,after] = await Promise.all(positionals.map(load));
    const matched = after.parentId === before.id && after.scenarioHash === before.scenarioHash
      && after.modelHash === before.modelHash && after.assertionHash === before.assertionHash && after.runtimeHash === before.runtimeHash;
    if (!matched) throw new Error("The candidate must replay that baseline with matching scenario, verifier and model digests.");
    console.log(values.json ? JSON.stringify({before,after},null,2) : summary(before)+"\n\n"+summary(after));
    process.exitCode = after.status === "passed" ? 0 : after.status === "failed" ? 1 : 2;
    return;
  }
  throw new Error("Usage: pnpm lab recover <run-id> | repair <baseline-id> | replay <baseline-id> <candidate.cjs> | compare <baseline-id> <candidate-run-id> [--json]");
}
void main().catch(error=>{
  console.error(error instanceof Error ? error.message : "Verification command failed.");
  process.exitCode=2;
});
