// Import a reviewed JavaScript mapper separately against every completed control.
import { createHash } from "node:crypto";
import { readTicketTool } from "../src/verification/tool-file";
import { setTimeout as delay } from "node:timers/promises";
import { matchedTicketPair } from "../src/verification/compare";
import { localHttp } from "../src/verification/local-http";
import {
  defaultScenario,
  faultKinds,
  type RunDetail,
} from "../src/verification/types";

type Trial = RunDetail & { runtimeHash: string | null };
const request = localHttp();

async function run(input: unknown) {
  const { id } = await request<{ id: string }>("/api/verification", input);
  console.error("Ticket trial", id);
  const signal = AbortSignal.timeout(180_000);
  for (;;) {
    const { run } = await request<{ run: Trial }>(
      "/api/verification/" + id,
      undefined,
      signal,
    );
    if (run.status === "passed" || run.status === "failed") return run;
    if (run.status !== "running")
      throw Error(run.id + " " + (run.error || run.status));
    await delay(300, undefined, { signal });
  }
}

function observation(r: Trial) {
  return {
    id: r.id,
    parentId: r.parentId,
    status: r.status,
    attempts: r.attempts,
    sourceHash: r.sourceHash,
    scenarioHash: r.scenarioHash,
    runtimeHash: r.runtimeHash,
    assertionHash: r.assertionHash,
    modelHash: r.modelHash,
    tickets: r.tickets.map((t) => t.id),
    checks: r.assertions.filter((a) => a.passed).length,
    contract: r.contract?.passed ?? null,
    checkerHash: r.contract?.checkerHash ?? null,
  };
}

async function main() {
  if (process.argv.length !== 3 || !/\.(?:c?js|ts)$/.test(process.argv[2])) {
    throw Error(
      "Usage: pnpm exec tsx scripts/ticket-suite.ts reviewed-mapper.cjs",
    );
  }
  const input = await readTicketTool(process.argv[2]);
  const { source } = input;
  const digest = createHash("sha256").update(source).digest("hex");
  const rows = [];
  for (const fault of faultKinds) {
    const base = await run({ scenario: defaultScenario(fault) });
    const proposal = await request<{ id: string }>(
      "/api/verification/" + base.id + "/import",
      input,
    );
    const candidate = await run({ candidateId: proposal.id });
    if (
      !matchedTicketPair(base, candidate) ||
      base.scenario.fault !== fault ||
      candidate.sourceHash !== digest
    ) {
      throw Error("Unmatched or incomplete evidence for " + fault);
    }
    rows.push({
      fault,
      base: observation(base),
      candidate: observation(candidate),
    });
  }
  if (new Set(rows.map((row) => row.base.sourceHash)).size !== 1)
    throw Error("Mixed baseline mappers");
  for (const key of [
    "checkerHash",
    "runtimeHash",
    "modelHash",
    "assertionHash",
  ] as const) {
    if (new Set(rows.map((row) => row.candidate[key])).size !== 1)
      throw Error("Mixed " + key);
  }
  const regressions = rows
    .filter((r) => r.base.checks === 6 && r.candidate.checks !== 6)
    .map((r) => r.fault);
  const passed = rows.every(
    (r) =>
      r.candidate.checks === 6 &&
      r.candidate.status === "passed" &&
      r.candidate.contract,
  );
  console.log(
    JSON.stringify({ version: 1, passed, regressions, rows }, null, 2),
  );
  if (!passed) process.exitCode = 1;
}
void main().catch((e) => {
  console.log(JSON.stringify({ version: 1, error: e.message }));
  process.exitCode = 2;
});
