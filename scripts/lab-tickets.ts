import { readFile } from "node:fs/promises";
import { localHttp } from "../src/verification/local-http";
import { parseArgs, stripVTControlCharacters } from "node:util";
import { setTimeout as delay } from "node:timers/promises";
import { defaultScenario, parseScenario, reviewedStatus, type RunDetail } from "../src/verification/types";
import { z } from "zod";
import { readTicketTool } from "../src/verification/tool-file";
import { matchedTicketPair } from "../src/verification/compare";
import type { Proposal } from "../src/verification/proposals";

const endpoint = process.env.LAB_BASE_URL ?? "http://127.0.0.1:3417";
const request: ReturnType<typeof localHttp> = (path, body, signal) => localHttp(endpoint)(path, body, signal);
function plain(text: string) {
  return stripVTControlCharacters(text).replace(/[\p{Cc}\p{Bidi_Control}]/gu, c => c === "\n" ? c : " ");
}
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
  return plain([`${run.id}  ${reviewedStatus(run).toUpperCase()}  ${run.scenario.name}`,
    `Tickets: ${run.tickets.length}   Attempts: ${run.attempts}   Duration: ${run.durationMs} ms`,
    ...run.assertions.map(a=>`${a.passed ? "PASS" : "FAIL"}  ${a.label} (expected ${a.expected}, observed ${a.actual})`),
    run.variant === "candidate" && (run.contract
      ? "Mapper contract: " + (run.contract.passed ? "PASS" : "FAIL") + "\n" +
        run.contract.checks.map(c => (c.passed ? "PASS " : "FAIL ") + c.label).join("\n")
      : "Mapper contract: UNVERIFIED"),
    run.error, `Inspect ${new URL("/verification/"+run.id,endpoint)}`].filter(Boolean).join("\n"));
}
async function main() {
  const command = process.argv[2];
  const {values,positionals,tokens} = parseArgs({args:process.argv.slice(3),tokens:true,allowPositionals:true,options:{
    json:{type:"boolean"}, candidate:{type:"string"}, tool:{type:"string"},
  }});
  const flags = tokens.filter(t => t.kind === "option");
  if (new Set(flags.map(f => f.name)).size !== flags.length || flags.some(f => f.value?.trim() === ""))
    throw new Error("Specify each option once and supply a nonempty value.");
  if (values.candidate) z.uuid().parse(values.candidate);
  if (command !== "verify") for (const id of command === "replay" ? positionals.slice(0, 1) : positionals) z.uuid().parse(id);
  if (command === "verify") {
    if (positionals.length>1 || (values.candidate && (positionals.length || values.tool)))
      throw new Error("Usage: pnpm lab verify [scenario.json] [--tool tool.cjs] | --candidate <proposal-id> [--json]");
    const input = values.candidate ? {candidateId:values.candidate} : {
      scenario: positionals[0] ? parseScenario(JSON.parse(await readFile(positionals[0],"utf8"))) : defaultScenario(),
      ...(values.tool ? await readTicketTool(values.tool) : {}),
    };
    const {id} = await request<{id:string}>("/api/verification",input);
    console.error("Ticket trial", id);
    const run = await wait(id);
    console.log(values.json ? JSON.stringify(run,null,2) : summary(run));
    process.exitCode = reviewedStatus(run) === "passed" ? 0 : run.status === "failed" ? 1 : 2;
    return;
  }
  if (values.tool || values.candidate) throw new Error("Tool and candidate options apply to verify only.");
  if (command === "replay" && positionals.length === 2) {
    const [baselineId,file] = positionals;
    const tool = await readTicketTool(file);
    const proposal = await request<{id:string}>(`/api/verification/${encodeURIComponent(baselineId)}/import`,tool);
    const trial = await request<{id:string}>("/api/verification",{candidateId:proposal.id});
    console.error("Ticket trial", trial.id);
    const run = await wait(trial.id);
    console.log(values.json ? JSON.stringify(run,null,2) : summary(run));
    process.exitCode = reviewedStatus(run) === "passed" ? 0 : run.status === "failed" ? 1 : 2;
    return;
  }
  if (command === "recover" && positionals.length === 1) {
    const run = await request<RunDetail>(`/api/verification/${encodeURIComponent(positionals[0])}/recover`, {});
    console.log(values.json ? JSON.stringify(run, null, 2) : summary(run));
    process.exitCode = reviewedStatus(run) === "passed" ? 0 : run.status === "failed" ? 1 : 2;
    return;
  }
  if (command === "repair" && positionals.length === 1) {
    const proposal = await request<Proposal>(`/api/verification/${encodeURIComponent(positionals[0])}/repair`,{});
    console.log(values.json ? JSON.stringify(proposal,null,2) : plain([proposal.id,proposal.status === "proposed" ? "Proposed · untested" : proposal.status,proposal.error,proposal.diff].filter(Boolean).join("\n")));
    process.exitCode = proposal.status === "proposed" ? 0 : 2;
    return;
  }
  if (command === "compare" && positionals.length === 2) {
    const [before,after] = await Promise.all(positionals.map(load));
    if (!matchedTicketPair(before, after)) throw new Error("Compare requires graded baseline and candidate records with the same nonempty runtime, scenario, verifier and model hashes, a matching parent and a checked mapper contract.");
    console.log(values.json ? JSON.stringify({before,after},null,2) : summary(before)+"\n\n"+summary(after));
    process.exitCode = after.status === "passed" ? 0 : after.status === "failed" ? 1 : 2;
    return;
  }
  throw new Error("Usage: pnpm lab recover <run-id> | repair <baseline-id> | replay <baseline-id> <candidate.cjs> | compare <baseline-id> <candidate-run-id> [--json]");
}
void main().catch(error=>{
  const message = plain(error instanceof Error ? error.message : "Verification command failed.");
  if (process.argv.includes("--json")) console.log(JSON.stringify({version:1, command:process.argv[2], exitCode:2, error:{message,hint:"See pnpm lab --help."}}));
  else console.error(message);
  process.exitCode=2;
});
