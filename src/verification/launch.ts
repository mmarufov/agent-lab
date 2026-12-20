import { createHash, randomUUID } from "node:crypto";
import { start, getRun } from "workflow/api";
import { HookConflictError } from "workflow/errors";
import { z } from "zod";
import type { Pool } from "pg";
import { allocateVerification, cancelVerification, failVerification, getVerificationRun } from "./core";
import { GUEST_SOURCE_LIMIT, TOOL_PATH, readBaselineSource } from "./guest";
import { getProposal, InputError, listProposals } from "./proposals";
import { freshBaselineMessage, runtimeFingerprint } from "./runtime-identity";
import { parseScenario, toolMetadata } from "./types";
import { ticketWorkflow, type TicketTrial } from "../workflows/ticket";

const admission = z.union([
  z.object({scenario:z.unknown(), ...toolMetadata, source:z.string().min(1).max(GUEST_SOURCE_LIMIT).optional(), requestId:z.uuid().optional()}).strict(),
  z.object({candidateId:z.uuid(),baselineId:z.uuid().optional(),requestId:z.uuid().optional()}).strict(),
]);

export async function launch(pool: Pool, input: unknown) {
  const body = admission.parse(input);
  const id = body.requestId ?? randomUUID();
  const fingerprint = await runtimeFingerprint(pool);
  let candidateId: string | null = null;
  let toolPath: string;
  let originalSource: string;
  let trial: TicketTrial;
  if ("candidateId" in body) {
    const proposal = await getProposal(pool, body.candidateId);
    if (!proposal?.source || proposal.status !== "proposed") throw new InputError("Select a saved proposal.");
    const original = await getVerificationRun(pool,proposal.runId);
    const parent = body.baselineId ? await getVerificationRun(pool,body.baselineId) : original;
    if (!parent || !original || [original, parent].some(run =>
      run.variant !== "baseline" || run.parentId !== null || !run.finishedAt || !["passed", "failed"].includes(run.status)))
      throw new InputError("The original trial and replay parent must both be completed, graded baselines.");
    if (parent.sourceHash !== original.sourceHash ||
        parent.assertionHash !== original.assertionHash || parent.modelHash !== original.modelHash ||
        parent.scenarioHash !== original.scenarioHash)
      throw new InputError("The proposal requires the original source, scenario, model and assertion versions.");
    const baselineIds = [...new Set([original.id, parent.id])];
    const {rows} = await pool.query<{runtime_hash:string|null}>(
      'SELECT runtime_hash FROM verification_launches WHERE run_id=ANY($1::uuid[])', [baselineIds]);
    if (rows.length !== baselineIds.length || rows.some(row => !row.runtime_hash)) {
      throw new InputError(`The baseline predates runtime fingerprints. ${freshBaselineMessage}`);
    }
    if (rows.some(row => row.runtime_hash !== fingerprint)) {
      throw new InputError(`The baseline used a different ticket service or runtime. ${freshBaselineMessage}`);
    }
    trial = {runId:id, parentId:parent.id, source:proposal.source, scenario:parent.scenario, variant:"candidate"};
    candidateId = proposal.id;
    toolPath = proposal.toolPath ?? "submitted-tool.cjs";
    originalSource = (await pool.query("SELECT original_source FROM verification_proposals WHERE id=$1", [proposal.id])).rows[0].original_source ?? proposal.source;
  } else {
    const scenario = parseScenario(body.scenario);
    const source = body.source ?? await readBaselineSource();
    if (Buffer.byteLength(source) > GUEST_SOURCE_LIMIT) throw new InputError("The tool source exceeds the guest limit.");
    toolPath = body.source ? body.toolPath ?? "submitted-tool.cjs" : TOOL_PATH;
    originalSource = body.source ? body.originalSource ?? source : source;
    trial = {runId:id, source, scenario, variant:"baseline"};
  }
  await allocateVerification(pool,trial);
  const saved = await pool.query<{workflow_id:string|null;candidate_id:string|null;runtime_hash:string|null}>(`INSERT INTO verification_launches(run_id,source,candidate_id,runtime_hash,tool_path,original_source)
    VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (run_id) DO UPDATE SET run_id=EXCLUDED.run_id
    WHERE verification_launches.tool_path=EXCLUDED.tool_path AND verification_launches.original_source=EXCLUDED.original_source
    RETURNING workflow_id,candidate_id,runtime_hash`,[id,trial.source,candidateId,fingerprint,toolPath,originalSource]);
  if (!saved.rows.length) throw new InputError("Request ID already belongs to a different source snapshot.");
  if (saved.rows[0].runtime_hash !== fingerprint) throw new InputError(`This request ID belongs to a different or unversioned runtime. ${freshBaselineMessage}`);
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
    pool.query(`SELECT current.workflow_id,current.tool_path,current.original_source,current.candidate_id,current.runtime_hash,original.runtime_hash AS parent_runtime_hash
      FROM verification_launches current LEFT JOIN verification_launches original ON original.run_id=$2
      WHERE current.run_id=$1`,[id,run.parentId]),
    listProposals(pool,run.parentId ?? id),
    run.parentId ? getVerificationRun(pool,run.parentId) : null,
  ]);
  const proposalId = launch.rows[0]?.candidate_id;
  if (proposalId && !proposals.some(proposal=>proposal.id === proposalId)) {
    const proposal = await getProposal(pool,proposalId);
    if (proposal) proposals.push(proposal);
  }
  const snapshot = launch.rows[0];
  return {run:{...run,toolPath:snapshot?.tool_path ?? null,
    originalHash:snapshot?.original_source ? createHash("sha256").update(snapshot.original_source).digest("hex") : null,
    runtimeHash:launch.rows[0]?.runtime_hash ?? null},
    parent:parent ? {...parent,runtimeHash:launch.rows[0]?.parent_runtime_hash ?? null} : null,proposals,workflowId:launch.rows[0]?.workflow_id ?? null,candidateId:launch.rows[0]?.candidate_id ?? null};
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
