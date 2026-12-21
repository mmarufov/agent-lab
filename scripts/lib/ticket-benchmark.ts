import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { matchedTicketPair } from "../../src/verification/compare";
import { localHttp } from "../../src/verification/local-http";
import { defaultScenario, reviewedStatus } from "../../src/verification/types";
import { waitForTicket, type TicketRecord } from "./ticket-poll";

const usage = "Usage: pnpm benchmark:tickets <proposal-id> [pairs:1..100]";
const digest = (text: string) => createHash("sha256").update(text).digest("hex");

function observation(run: TicketRecord["run"]) {
  return {
    id: run.id, parentId: run.parentId, status: reviewedStatus(run), sourceHash: run.sourceHash,
    runtimeHash: run.runtimeHash, modelHash: run.modelHash, assertionHash: run.assertionHash,
    scenarioHash: run.scenarioHash, checkerHash: run.contract?.checkerHash ?? null,
    contract: run.contract?.passed ?? null, tickets: run.tickets.map(t => t.id),
    durationMs: run.durationMs, attempts: run.attempts,
    faults: run.events.filter(e => e.kind === "fault").length, error: run.error,
  };
}

export async function benchmark(args: string[], connect = localHttp, emit = console.log) {
  if (args.length === 1 && ["--help", "-h"].includes(args[0])) {
    emit(usage + "\nRun matched lost-confirmation trials against one reviewed proposal. Default 20 pairs.");
    return 0;
  }
  if (args.length < 1 || args.length > 2 || !z.uuid().safeParse(args[0]).success ||
      (args.length === 2 && !/^(?:[1-9]\d?|100)$/.test(args[1]))) throw Error(usage);
  const candidateId = args[0].toLowerCase(), count = Number(args[1] ?? 20);
  const request = connect();
  const seen = new Set<string>();
  async function evaluate(input: unknown) {
    const { id } = await request<{ id: string }>("/api/verification", input);
    if (seen.has(id)) throw Error("Repeated ticket trial ID " + id);
    seen.add(id);
    const record = await waitForTicket(request, id);
    const { run } = record;
    if (!["failed", "passed"].includes(run.status) || !run.finishedAt || run.error)
      throw Error("Trial " + id + " did not finish with a graded result.");
    return record;
  }

  const scenario = defaultScenario();
  const expectedHash = digest(JSON.stringify(scenario));
  let previous: string[] | undefined;
  let passed = true;
  for (let index = 1; index <= count; index++) {
    const first = await evaluate({ scenario });
    const baseline = first.run;
    if (first.candidateId !== null || baseline.variant !== "baseline" || baseline.parentId !== null ||
        baseline.scenarioHash !== expectedHash || !isDeepStrictEqual(baseline.scenario, scenario))
      throw Error("Unexpected benchmark baseline " + baseline.id);
    const second = await evaluate({ candidateId, baselineId: baseline.id });
    const candidate = second.run;
    const proposal = second.proposals?.find(p => p.id === candidateId);
    if (second.candidateId !== candidateId || proposal?.status !== "proposed" || !proposal.source ||
        candidate.sourceHash !== digest(proposal.source) || !isDeepStrictEqual(candidate.scenario, scenario) ||
        !matchedTicketPair(baseline, candidate))
      throw Error("Unmatched or incomplete ticket evidence for " + baseline.id + " and " + candidate.id);
    const settings = [
      baseline.sourceHash, candidate.sourceHash, candidate.runtimeHash!, candidate.modelHash,
      candidate.assertionHash, candidate.scenarioHash, candidate.contract!.checkerHash,
    ];
    if (previous && !isDeepStrictEqual(previous, settings))
      throw Error("Mixed benchmark sources or settings at pair " + index);
    previous = settings;
    const improvement = reviewedStatus(baseline) === "failed" && reviewedStatus(candidate) === "passed";
    passed &&= improvement;
    emit(JSON.stringify({
      pair: index, candidateId, passed: improvement, baseline: observation(baseline), candidate: observation(candidate),
    }));
  }
  return passed ? 0 : 1;
}
