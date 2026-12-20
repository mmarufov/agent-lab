import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { getVerificationRun } from "./core";
import { proposeRepair } from "./repair";

export interface Proposal {
  id: string;
  runId: string;
  toolPath: string | null;
  status: "generating" | "failed" | "proposed";
  source: string | null;
  diff: string | null;
  model: string | null;
  error: string | null;
  durationMs: number | null;
  usage: Record<string, unknown> | null;
}

const columns = 'id, tool_path AS "toolPath", run_id AS "runId", status, source, diff, model, error, usage, duration_ms AS "durationMs"';

export async function getProposal(pool: Pool, id: string) {
  const result = await pool.query<Proposal>(`SELECT ${columns} FROM verification_proposals WHERE id=$1`, [id]);
  return result.rows[0] ?? null;
}

export async function listProposals(pool: Pool, runId: string) {
  const result = await pool.query<Proposal>(`SELECT ${columns} FROM verification_proposals WHERE run_id=$1 ORDER BY started_at DESC`, [runId]);
  return result.rows;
}

export class InputError extends Error {}

export async function generateProposal(pool: Pool, id: string) {
  const run = await getVerificationRun(pool, id);
  if (!run || run.status !== "failed" || run.variant !== "baseline")
    throw new InputError("Select a baseline with a failed independent assertion.");

  // Persist admission before inference. Interrupted attempts remain inspectable.
  await pool.query(`UPDATE verification_proposals SET status='failed', error='Generation interrupted or timed out'
    WHERE run_id=$1 AND status='generating' AND started_at < now() - interval '6 minutes'`, [id]);
  const proposalId = randomUUID();
  const admitted = await pool.query(`INSERT INTO verification_proposals (id,run_id,status)
    VALUES ($1,$2,'generating') ON CONFLICT DO NOTHING`, [proposalId,id]);
  if (!admitted.rowCount) throw new InputError("A repair is already running for this baseline.");

  const started = Date.now();
  try {
    // Feed back bounded observations from actual candidate replays. The proposal
    // model never gets held-out mapper cases, helpers, environment, or SQL access.
    const previous = await pool.query(`SELECT left(p.source,1600) AS proposed_source,
      r.status AS replay_status,left(r.error,500) AS runtime_error,
      (SELECT jsonb_agg(jsonb_build_object('ticketId', t.id, 'receivedKey', t.idempotency_key) ORDER BY t.created_at)
       FROM verification_tickets t WHERE t.run_id=r.id) AS stored_receipts
      FROM verification_proposals p JOIN verification_launches l ON l.candidate_id=p.id
      JOIN verification_runs r ON r.id=l.run_id
      WHERE p.run_id=$1 AND r.status IN ('failed','error') ORDER BY r.finished_at DESC LIMIT 2`,[id]);
    const evidence = JSON.stringify({
      scenario: run.scenario, assertions: run.assertions, tickets: run.tickets, priorAttempts:previous.rows,
      trace: run.events.map(({kind,title,data}) => ({kind,title,data})), response: run.response,
    });
    const saved = await pool.query<{source: string;tool_path:string|null}>("SELECT source,tool_path FROM verification_launches WHERE run_id=$1", [id]);
    if (!saved.rows.length) throw new Error("The source snapshot for this trial is unavailable.");
    const path = saved.rows[0].tool_path ?? "submitted-tool.cjs";
    const candidate = await proposeRepair({path, source: saved.rows[0].source, evidence, signal: AbortSignal.timeout(300_000)});
    await pool.query(`UPDATE verification_proposals SET status='proposed', source=$2, diff=$3, model=$4, duration_ms=$5, usage=$6::jsonb, tool_path=$7 WHERE id=$1 AND status='generating'`,
      [proposalId,candidate.source,candidate.diff,candidate.model,candidate.durationMs,JSON.stringify(candidate.usage),path.endsWith(".ts") ? "executed-mapper.cjs" : path]);
  } catch (error) {
    const message = error instanceof Error ? error.message.slice(0,500) : "Local inference failed.";
    await pool.query("UPDATE verification_proposals SET status='failed',error=$2,duration_ms=$3 WHERE id=$1 AND status='generating'",
      [proposalId,message,Date.now()-started]);
  }
  return (await getProposal(pool, proposalId))!;
}
