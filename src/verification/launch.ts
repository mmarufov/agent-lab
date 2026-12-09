import { randomUUID } from "node:crypto";
import { start, getRun } from "workflow/api";
import { HookConflictError } from "workflow/errors";
import { z } from "zod";
import type { Pool } from "pg";
import { allocateVerification, cancelVerification, failVerification, getVerificationRun } from "./core";
import { GUEST_SOURCE_LIMIT, readBaselineSource } from "./guest";
import { getProposal, InputError, listProposals } from "./proposals";
import { parseScenario } from "./types";
import { ticketWorkflow, type TicketTrial } from "../workflows/ticket";

const admission = z.union([
  z.object({scenario:z.unknown(), source:z.string().min(1).max(GUEST_SOURCE_LIMIT).optional(), requestId:z.uuid().optional()}).strict(),
  z.object({candidateId:z.uuid(),baselineId:z.uuid().optional(),requestId:z.uuid().optional()}).strict(),
]);

export async function launch(pool: Pool, input: unknown) {
  const body = admission.parse(input);
  const id = body.requestId ?? randomUUID();
  let candidateId: string | null = null;
  let trial: TicketTrial;
  if ("candidateId" in body) {
    const proposal = await getProposal(pool, body.candidateId);
    if (!proposal?.source || proposal.status !== "proposed") throw new InputError("Select a saved proposal.");
    const original = await getVerificationRun(pool,proposal.runId);
    const parent = body.baselineId ? await getVerificationRun(pool,body.baselineId) : original;
    if (!parent || parent.variant !== "baseline" || !original || parent.sourceHash !== original.sourceHash ||
        parent.assertionHash !== original.assertionHash || parent.modelHash !== original.modelHash ||
        parent.scenarioHash !== original.scenarioHash)
      throw new InputError("The proposal requires the original source, scenario, model and assertion versions.");
    trial = {runId:id, parentId:parent.id, source:proposal.source, scenario:parent.scenario, variant:"candidate"};
    candidateId = proposal.id;
  } else {
    const scenario = parseScenario(body.scenario);
    const source = body.source ?? await readBaselineSource();
    if (Buffer.byteLength(source) > GUEST_SOURCE_LIMIT) throw new InputError("The tool source exceeds the guest limit.");
    trial = {runId:id, source, scenario, variant:"baseline"};
  }
  await allocateVerification(pool,trial);
  const saved = await pool.query<{workflow_id:string|null;candidate_id:string|null}>(`INSERT INTO verification_launches(run_id,source,candidate_id)
    VALUES ($1,$2,$3) ON CONFLICT (run_id) DO UPDATE SET run_id=EXCLUDED.run_id RETURNING workflow_id,candidate_id`,[id,trial.source,candidateId]);
  if (saved.rows[0].candidate_id !== candidateId) throw new InputError("Request ID already belongs to another proposal.");
  if (saved.rows[0].workflow_id) return {id,workflowId:saved.rows[0].workflow_id};
  let workflowId: string;
  try {
    const handle = await start(ticketWorkflow,[trial],{hook:{token:`ticket:${id}`}});
    workflowId = handle.runId;
  } catch (error) {
    if (HookConflictError.is(error) && error.conflictingRunId) workflowId = error.conflictingRunId;
    else {
      await failVerification(pool,id,"Workflow admission failed. Check the local runtime.");
      throw error;
    }
  }
  await pool.query("UPDATE verification_launches SET workflow_id=$2 WHERE run_id=$1",[id,workflowId]);
  return {id,workflowId};
}

export async function detail(pool: Pool, id: string) {
  const run = await getVerificationRun(pool,id);
  if (!run) return null;
  const [launch,proposals,parent] = await Promise.all([
    pool.query("SELECT workflow_id,candidate_id FROM verification_launches WHERE run_id=$1",[id]),
    listProposals(pool,run.parentId ?? id),
    run.parentId ? getVerificationRun(pool,run.parentId) : null,
  ]);
  const proposalId = launch.rows[0]?.candidate_id;
  if (proposalId && !proposals.some(proposal=>proposal.id === proposalId)) {
    const proposal = await getProposal(pool,proposalId);
    if (proposal) proposals.push(proposal);
  }
  return {run,parent,proposals,workflowId:launch.rows[0]?.workflow_id ?? null,candidateId:launch.rows[0]?.candidate_id ?? null};
}

export async function cancel(pool: Pool, id: string) {
  const current = await detail(pool,id);
  if (!current) throw new InputError("Unknown trial.");
  if (current.run.status === "running") {
    await cancelVerification(pool,id);
    if (current.workflowId) await getRun(current.workflowId).cancel();
  }
  return {id};
}
