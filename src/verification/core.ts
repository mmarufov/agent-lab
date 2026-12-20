import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { transaction } from "@agent-lab/lab/database";
import { validatedContract } from "./mapper-evidence";
import { checkMapperContract } from "./mapper-contract";
import { runTicketAgent } from "./agent";
import { assertRuntimeIdentity } from "./runtime-identity";
import { readBaselineSource } from "./guest";
import { callTicketService, event, type Queryable, type VerificationPool } from "./service";
import { parseScenario, type RunDetail, type RunSummary, type Scenario, type Ticket, type Variant } from "./types";
import { contractEvidenceError, evidenceError, verifyTicketOutcome } from "./verifier";

export interface VerificationOptions {
  scenario: Scenario; source?: string; variant?: Variant; parentId?: string; runId?: string; signal?: AbortSignal;
}
type RunRow = {
  mapper_contract: RunDetail["contract"];
  id: string; scenario: Scenario; source_hash: string; scenario_hash: string; assertion_hash: string; model_hash: string;
  parent_id: string | null; status: RunSummary["status"]; variant: Variant; stage: "allocated" | "executing" | "executed" | "sealed";
  started_at: Date; finished_at: Date | null; error: string | null; response: string | null; assertions: RunDetail["assertions"];
};
const hash = (value: string) => createHash("sha256").update(value).digest("hex");

async function sourceDigest(...paths: string[]) {
  // Both CLI and the local Next/Workflow server start at the repository root.
  const parts = await Promise.all(paths.map(file => readFile(resolve("src/verification", file), "utf8")));
  return hash(JSON.stringify(parts));
}
const checkerFiles = ["mapper-contract.ts", "mapper-evidence.ts", "guest.ts"];
const assertionFiles = ["verifier.ts", "types.ts", ...checkerFiles];

async function identity(opts: VerificationOptions) {
  const scenario = parseScenario(opts.scenario);
  const source = opts.source ?? await readBaselineSource();
  const [assertionHash, modelHash, checkerHash] = await Promise.all([
    sourceDigest(...assertionFiles), sourceDigest("agent.ts"), sourceDigest(...checkerFiles),
  ]);
  return { scenario, source, variant: opts.variant ?? "baseline", parentId: opts.parentId ?? null,
    scenarioHash: hash(JSON.stringify(scenario)), sourceHash: hash(source), assertionHash, modelHash, checkerHash };
}
function sameIdentity(row: RunRow, spec: Awaited<ReturnType<typeof identity>>) {
  return row.source_hash === spec.sourceHash && row.scenario_hash === spec.scenarioHash && row.variant === spec.variant &&
    row.parent_id === spec.parentId && row.assertion_hash === spec.assertionHash && row.model_hash === spec.modelHash;
}
function summary(row: RunRow): RunSummary {
  return { id: row.id, contract: row.mapper_contract && validatedContract(row.mapper_contract, row.source_hash), scenario: row.scenario, variant: row.variant, status: row.status, parentId: row.parent_id,
    sourceHash: row.source_hash, scenarioHash: row.scenario_hash, assertionHash: row.assertion_hash, modelHash: row.model_hash,
    startedAt: row.started_at.toISOString(), finishedAt: row.finished_at?.toISOString() ?? null,
    durationMs: row.finished_at ? row.finished_at.getTime() - row.started_at.getTime() : null };
}
export async function listVerificationRuns(pool: VerificationPool): Promise<RunSummary[]> {
  return (await pool.query<RunRow>("SELECT * FROM verification_runs ORDER BY started_at DESC, id DESC LIMIT 200")).rows.map(summary);
}
async function detail(db: Queryable, row: RunRow): Promise<RunDetail> {
  const events = (await db.query<{ seq: string; kind: RunDetail["events"][number]["kind"]; title: string; happened_at: Date; data: Record<string, unknown> }>(
    "SELECT seq,kind,title,happened_at,data FROM verification_events WHERE run_id=$1 ORDER BY seq", [row.id],
  )).rows.map(item => ({ seq: Number(item.seq), kind: item.kind, title: item.title, data: item.data, at: item.happened_at.toISOString() }));
  const tickets = (await db.query<{ id: string; subject: string; customer: string; idempotency_key: string | null; created_at: Date }>(
    "SELECT id,subject,customer,idempotency_key,created_at FROM verification_tickets WHERE run_id=$1 ORDER BY created_at,id", [row.id],
  )).rows.map((ticket): Ticket => ({ id: ticket.id, subject: ticket.subject, customer: ticket.customer,
    idempotencyKey: ticket.idempotency_key, createdAt: ticket.created_at.toISOString() }));
  return { ...summary(row), response: row.response, error: row.error, assertions: row.assertions, model: "deterministic-fixture",
    events, tickets, attempts: events.filter(item => item.kind === "tool" && item.data.phase === "start").length };
}

export async function getVerificationRun(pool: VerificationPool, id: string): Promise<RunDetail | null> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return null;
  return transaction(pool, async client => {
    await client.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const row = (await client.query<RunRow>("SELECT * FROM verification_runs WHERE id=$1", [id])).rows[0];
    return row ? detail(client, row) : null;
  });
}

export async function allocateVerification(pool: VerificationPool, opts: VerificationOptions): Promise<string> {
  const spec = await identity(opts);
  const id = opts.runId ?? randomUUID();
  if ((spec.variant === "candidate") !== Boolean(spec.parentId)) throw new Error("Candidates must name their baseline run");
  await transaction(pool, async db => {
    if (spec.parentId) {
      const parent = (await db.query<RunRow>("SELECT * FROM verification_runs WHERE id=$1", [spec.parentId])).rows[0];
      if (!parent || parent.variant !== "baseline" || !["passed", "failed"].includes(parent.status) ||
        parent.scenario_hash !== spec.scenarioHash || parent.assertion_hash !== spec.assertionHash || parent.model_hash !== spec.modelHash) {
        throw new Error("Candidate requires a completed baseline with identical scenario, grader, and model");
      }
    }
    const added = await db.query(
      `INSERT INTO verification_runs(id,scenario,source_hash,scenario_hash,assertion_hash,model_hash,variant,parent_id)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT(id) DO NOTHING`,
      [id, spec.scenario, spec.sourceHash, spec.scenarioHash, spec.assertionHash, spec.modelHash, spec.variant, spec.parentId],
    );
    if (added.rowCount) await event(db, id, "run", "Evaluation allocated", {
      model: "deterministic-fixture", customerContext: "customer-1042",
      checkerHash: spec.checkerHash, sourceHash: spec.sourceHash,
    });
    else {
      const existing = (await db.query<RunRow>("SELECT * FROM verification_runs WHERE id=$1", [id])).rows[0];
      if (!sameIdentity(existing, spec)) throw new Error("Run ID already belongs to a different verification input");
    }
  });
  return id;
}
async function stop(db: Queryable, id: string, status: "cancelled" | "error", reason: string) {
  const result = await db.query("UPDATE verification_runs SET status=$2,stage='sealed',finished_at=clock_timestamp(),error=$3 WHERE id=$1 AND status='running'",
    [id, status, reason.slice(0, 400)]);
  if (result.rowCount) await event(db, id, "run", status === "error" ? "Evaluation error" : "Evaluation cancelled", { reason: reason.slice(0, 400) });
}
export async function cancelVerification(pool: VerificationPool, runId: string) {
  await transaction(pool, db => stop(db, runId, "cancelled", "Cancelled by operator"));
}
// A worker holds the matching session lock throughout its entire side-effecting phase.
// A disconnected worker cannot write tickets through a new session. Taking the lock
// here proves that the executing stage has no live owner, even across process crashes.
export async function recoverVerification(pool: VerificationPool, runId: string): Promise<RunDetail | null> {
  const stage = await transaction(pool, async db => {
    const lock = await db.query<{ owned: boolean }>(
      "SELECT pg_try_advisory_xact_lock(hashtextextended($1, 583)) AS owned", [runId],
    );
    if (!lock.rows[0].owned) return "active";
    const row = (await db.query<Pick<RunRow, "stage">>(
      "SELECT stage FROM verification_runs WHERE id=$1 FOR UPDATE", [runId],
    )).rows[0];
    if (row?.stage === "executing") {
      await stop(db, runId, "error", "The execution worker stopped. Recorded tickets were preserved and the operation was not retried.");
    }
    return row?.stage;
  });
  if (stage === "executed") return finishVerification(pool, runId);
  return getVerificationRun(pool, runId);
}

export async function failVerification(pool: VerificationPool, runId: string, reason: string) {
  await transaction(pool, db => stop(db, runId, "error", reason));
}
export async function executeVerification(pool: VerificationPool, opts: VerificationOptions & { runId: string }) {
  const spec = await identity(opts);
  const { runId } = opts;
  const timeout = AbortSignal.timeout(90_000);
  const signal = opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout;
  const db = await pool.connect();
  let lockHeld = false;
  let releaseError = false;
  try {
    // A session lock distinguishes a concurrent worker from an interrupted owner.
    // All writes use this same session. A lost connection cannot leave an old writer active.
    await db.query("SELECT pg_advisory_lock(hashtextextended($1, 583))", [runId]);
    lockHeld = true;
    const row = (await db.query<RunRow>("SELECT * FROM verification_runs WHERE id=$1", [runId])).rows[0];
    if (!row || !sameIdentity(row, spec)) throw new Error("Run identity mismatch");
    if (row.stage === "sealed" || row.stage === "executed") return;
    if (row.stage === "executing") {
      await stop(db, runId, "error", "Execution interrupted after ownership was claimed. Side effects were not replayed.");
      return;
    }
    const claimed = await db.query("UPDATE verification_runs SET stage='executing' WHERE id=$1 AND stage='allocated'", [runId]);
    if (!claimed.rowCount) return;
    try {
      await assertRuntimeIdentity(db, runId);
      const operationId = randomUUID();
      await event(db, runId, "run", "Agent execution started", { operationId, maxAttempts: spec.scenario.maxAttempts });
      const response = await runTicketAgent(spec.scenario,
        (subject, attempt) => callTicketService(db, runId, spec.scenario, spec.source, subject, attempt, signal, operationId),
        (step, decision) => event(db, runId, "model", "Deterministic model call", { step, decision, subject: spec.scenario.subject, operationId, callId: "call-" + step }),
        signal,
      );
      const contract = spec.variant === "candidate" ? {
        sourceHash: spec.sourceHash,
        checkerHash: spec.checkerHash,
        ...await checkMapperContract(spec.source, signal),
      } : null;
      const saved = await db.query(
        "UPDATE verification_runs SET response=$2,mapper_contract=$3,stage='executed' WHERE id=$1 AND stage='executing'",
        [runId, response, contract]);
      if (saved.rowCount) await event(db, runId, "run", "Agent returned its response", {
        response, ...(contract ? { mapperReceipts: contract.receipts } : {}),
      });
    } catch (error) {
      await stop(db, runId, opts.signal?.aborted ? "cancelled" : "error", error instanceof Error ? error.message : "Unknown execution error");
    }
  } finally {
    if (lockHeld) {
      try { await db.query("SELECT pg_advisory_unlock(hashtextextended($1, 583))", [runId]); }
      catch { releaseError = true; }
    }
    db.release(releaseError);
  }
}
export async function finishVerification(pool: VerificationPool, runId: string): Promise<RunDetail> {
  // The evaluator reads a consistent read-only snapshot after the agent has returned.
  const snapshot = await getVerificationRun(pool, runId);
  if (!snapshot) throw new Error("Unknown verification run");
  if (snapshot.status !== "running") return snapshot;
  if (snapshot.response === null) throw new Error("Agent execution has not finished");
  if (snapshot.assertionHash !== await sourceDigest(...assertionFiles)) throw new Error("Verifier source changed during the run");
  const checkerHash = await sourceDigest(...checkerFiles);
  const integrityError = contractEvidenceError(snapshot, checkerHash) ?? evidenceError(snapshot);
  if (integrityError) {
    await failVerification(pool, runId, integrityError);
    return (await getVerificationRun(pool, runId))!;
  }
  const assertions = verifyTicketOutcome(snapshot);
  const status = assertions.every(check => check.passed) && snapshot.contract?.passed !== false ? "passed" : "failed";
  await transaction(pool, async db => {
    const sealed = await db.query(
      "UPDATE verification_runs SET assertions=$2::jsonb,status=$3,stage='sealed',finished_at=clock_timestamp() WHERE id=$1 AND stage='executed'",
      [runId, JSON.stringify(assertions), status],
    );
    if (!sealed.rowCount) return;
    for (const check of assertions) await event(db, runId, "assertion", check.label, { ...check });
    await event(db, runId, "run", "Verification completed", { status });
  });
  return (await getVerificationRun(pool, runId))!;
}
export async function runVerification(pool: VerificationPool, opts: VerificationOptions): Promise<RunDetail> {
  const runId = await allocateVerification(pool, opts);
  await executeVerification(pool, { ...opts, runId });
  return finishVerification(pool, runId);
}
