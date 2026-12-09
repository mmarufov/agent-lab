import { getWorkflowMetadata } from "workflow";
import { allocateVerification, executeVerification, failVerification, finishVerification } from "../verification/core";
import { verificationPool } from "../verification/store";
import type { Scenario, Variant } from "../verification/types";

export interface TicketTrial {
  runId: string;
  scenario: Scenario;
  source: string;
  variant: Variant;
  parentId?: string;
}

async function allocate(trial: TicketTrial, workflowId: string) {
  "use step";
  const pool = verificationPool();
  await allocateVerification(pool,trial);
  await pool.query("UPDATE verification_launches SET workflow_id=$2 WHERE run_id=$1 AND (workflow_id IS NULL OR workflow_id=$2)",[trial.runId,workflowId]);
}

async function execute(trial: TicketTrial) {
  "use step";
  await executeVerification(verificationPool(),trial);
}
// Re-entry is guarded by the saved execution stage. Only the ticket adapter
// owns the scenario retry budget.
execute.maxRetries = 1;

async function grade(id: string) {
  "use step";
  await finishVerification(verificationPool(),id);
}

async function interrupted(id: string) {
  "use step";
  await failVerification(verificationPool(),id,"Workflow could not finish. Inspect the recorded events.");
}

export async function ticketWorkflow(trial: TicketTrial) {
  "use workflow";
  try {
    await allocate(trial,getWorkflowMetadata().workflowRunId);
    await execute(trial);
    await grade(trial.runId);
  } catch (error) {
    await interrupted(trial.runId);
    throw error;
  }
  return trial.runId;
}
