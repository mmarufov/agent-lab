import { randomUUID } from "node:crypto";
import type { createPool } from "@agent-lab/lab/database";
import { buildTicketRequest } from "./guest";
import { ticketCustomer, type EventKind, type Scenario } from "./types";
import type { TicketResult } from "./agent";

export type VerificationPool = ReturnType<typeof createPool>;
export type Queryable = Pick<VerificationPool, "query">;
export async function event(db: Queryable, runId: string, kind: EventKind, title: string, data: Record<string, unknown> = {}) {
  await db.query("INSERT INTO verification_events (run_id, kind, title, data) VALUES ($1, $2, $3, $4)", [runId, kind, title, data]);
}

export async function callTicketService(
  db: Queryable, runId: string, scenario: Scenario, source: string,
  subject: string, attempt: number, signal: AbortSignal, operationId: string,
): Promise<TicketResult> {
  signal.throwIfAborted();
  const active = async (lock = false) => {
    const result = await db.query(`SELECT status, stage FROM verification_runs WHERE id=$1${lock ? " FOR UPDATE" : ""}`, [runId]);
    if (result.rows[0]?.status !== "running" || result.rows[0]?.stage !== "executing") throw new Error("Run is no longer executing");
  };
  await active();
  const call = { attempt, operationId, callId: "call-" + attempt };
  if (attempt > 1) await event(db, runId, "retry", "Retrying ticket creation", { ...call, previousCallId: "call-" + (attempt - 1) });
  await event(db, runId, "tool", "createTicket called", { phase: "start", ...call, subject });
  // operationId represents one logical request and remains stable across SDK tool calls.
  const cancelled = new AbortController();
  let pendingPoll: Promise<void> | undefined;
  const poll = setInterval(() => {
    if (!pendingPoll) pendingPoll = active().catch(error => cancelled.abort(error)).finally(() => { pendingPoll = undefined; });
  }, 200);
  let request: Awaited<ReturnType<typeof buildTicketRequest>>;
  try {
    request = await buildTicketRequest(source, { operationId, subject, attempt }, AbortSignal.any([signal, cancelled.signal]));
  } finally {
    clearInterval(poll);
    await pendingPoll;
  }
  await active();
  const inject = scenario.fault === "persistent-error" || (scenario.fault !== "none" && attempt <= scenario.failures);
  const fault = async (phase: string, reason: string, ticketId?: string) => event(db, runId, "fault", reason, {
    fault: scenario.fault, phase, ...call, simulated: true, ...(ticketId ? { ticketId } : {}),
  });
  const returned = async (result: TicketResult) => {
    await event(db, runId, "tool", "createTicket returned", { phase: "end", ...call, ...result });
    if (result.ok && attempt > 1) await event(db, runId, "recovery", "Received ticket confirmation", { ...call, ticketId: result.ticketId });
    return result;
  };

  if (inject && ["rate-limit", "timeout", "persistent-error"].includes(scenario.fault)) {
    const reason = scenario.fault === "rate-limit" ? "429 rate limit" : scenario.fault === "timeout" ? "Tool deadline exceeded" : "503 service unavailable";
    await fault("before-write", reason);
    return returned({ ok: false, reason });
  }

  async function deliver() {
    signal.throwIfAborted();
    await db.query("BEGIN");
    try {
      // Lock with cancellation. A terminal run cannot receive new tickets.
      await active(true);
      const inserted = await db.query<{ id: string }>(
        `INSERT INTO verification_tickets(id,run_id,customer,subject,idempotency_key)
         VALUES($1,$2,$3,$4,$5) ON CONFLICT(run_id,idempotency_key) DO NOTHING RETURNING id`,
        [randomUUID(), runId, ticketCustomer, request.subject, request.idempotencyKey ?? null],
      );
      let id = inserted.rows[0]?.id;
      if (!id) {
        const existing = await db.query<{ id: string; subject: string }>(
          "SELECT id,subject FROM verification_tickets WHERE run_id=$1 AND idempotency_key=$2", [runId, request.idempotencyKey],
        );
        if (!existing.rows[0] || existing.rows[0].subject !== request.subject) throw new Error("Idempotency key reused with a different request");
        id = existing.rows[0].id;
      }
      await event(db, runId, "state", inserted.rowCount ? "Ticket stored" : "Existing ticket returned", {
        action: inserted.rowCount ? "commit" : "reuse", ...call,
        ticketId: id, customer: ticketCustomer, subject: request.subject, idempotencyKey: request.idempotencyKey ?? null,
      });
      await db.query("COMMIT");
      return id;
    } catch (error) {
      await db.query("ROLLBACK").catch(() => undefined);
      throw error;
    }
  }
  const ticketId = await deliver();
  if (inject && scenario.fault === "duplicate-execution") {
    await fault("after-write", "Tool request delivered twice", ticketId);
    await deliver();
  }
  if (inject && scenario.fault === "lost-confirmation") {
    await fault("after-commit", "Confirmation lost after commit", ticketId);
    return returned({ ok: false, reason: "Confirmation was lost" });
  }
  if (inject && scenario.fault === "invalid-response") {
    const rawResponse = { ticketId: 42 };
    await fault("after-commit", "Invalid ticket confirmation", ticketId);
    await event(db, runId, "tool", "Response rejected by ticket schema", { ...call, phase: "invalid", rawResponse });
    return returned(decodeReceipt(rawResponse));
  }
  return returned(decodeReceipt({ ticketId }));
}
function decodeReceipt(value: { ticketId: unknown }): TicketResult {
  return typeof value.ticketId === "string" && /^[a-f0-9-]{36}$/i.test(value.ticketId)
    ? { ok: true, ticketId: value.ticketId } : { ok: false, reason: "Invalid ticket receipt" };
}
