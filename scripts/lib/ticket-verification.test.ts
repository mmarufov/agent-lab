import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPool } from "@agent-lab/lab/database";
import { migrate } from "@agent-lab/lab/migrate";
import { allocateVerification, cancelVerification, executeVerification, finishVerification, getVerificationRun, recoverVerification, runVerification } from "../../src/verification/core";
import { defaultScenario, parseScenario, type FaultKind } from "../../src/verification/types";
import { verifyTicketOutcome } from "../../src/verification/verifier";

const admin = createPool();
const schema = "ticket_test_" + randomUUID().replaceAll("-", "");
const url = new URL(process.env.DATABASE_URL!);
url.searchParams.set("options", `-c search_path=${schema}`);
const pool = createPool(url.toString());
beforeAll(async () => {
  await admin.query(`CREATE SCHEMA "${schema}"`);
  await migrate(pool);
});
afterAll(async () => {
  await pool.end();
  await admin.query(`DROP SCHEMA "${schema}" CASCADE`);
  await admin.end();
});

describe("ticket verification", () => {
  it("rejects unexpected grading fields, oversized budgets, and unsupported faults", () => {
    const scenario = defaultScenario();
    for (const extra of [{ expected: { disabled: true } }, { maxAttempts: 0 }, { maxAttempts: 9 }, { fault: "unexpected" }, { grader: "always-pass" }]) {
      expect(() => parseScenario({ ...scenario, ...extra })).toThrow();
    }
  });

  it("replays the same fault against isolated tool source, independently verifies records, and refuses scenario tampering", async () => {
    const scenario = defaultScenario();
    const baseline = await runVerification(pool, { scenario });
    expect(baseline.status, baseline.error ?? "").toBe("failed");
    expect(baseline.tickets).toHaveLength(2);
    expect(baseline.attempts).toBe(2);
    expect(baseline.response).toContain(baseline.tickets[1].id);
    expect(baseline.assertions.filter(a => !a.passed).map(a => a.id)).toEqual(["ticket-count", "truthful-response"]);
    const source = "module.exports = ({subject,operationId}) => ({subject,idempotencyKey:operationId})";
    const opts = { source, variant: "candidate" as const, parentId: baseline.id, scenario };
    const repaired = await runVerification(pool, opts);
    expect(repaired.status, repaired.error ?? "").toBe("passed");
    expect(repaired.sourceHash).not.toBe(baseline.sourceHash);
    expect(repaired.scenarioHash).toBe(baseline.scenarioHash);
    expect(repaired.assertionHash).toBe(baseline.assertionHash);
    expect(repaired.modelHash).toBe(baseline.modelHash);
    expect(repaired.events.filter(e => e.kind === "fault")).toHaveLength(1);
    expect(repaired.tickets).toHaveLength(1);
    expect(repaired.attempts).toBe(2);
    await expect(allocateVerification(pool, { ...opts, scenario: { ...scenario, expected: { tickets: 2, response: "created" } } })).rejects.toThrow(/identical/);
    const wrongCustomer = { ...repaired, tickets: repaired.tickets.map(t => ({ ...t, customer: "another-customer" })) };
    expect(verifyTicketOutcome(wrongCustomer).find(c => c.id === "ticket-scope")?.passed).toBe(false);
  }, 45_000);

  const cases: [FaultKind, number, number, string][] = [
    ["none", 1, 1, "passed"], ["rate-limit", 1, 2, "passed"], ["timeout", 1, 2, "passed"],
    ["persistent-error", 0, 2, "passed"], ["duplicate-execution", 2, 1, "failed"], ["invalid-response", 2, 2, "failed"],
  ];
  it.each(cases)("runs %s with actual persisted state", async (fault, count, attempts, status) => {
    const run = await runVerification(pool, { scenario: defaultScenario(fault) });
    expect(run.status, run.error ?? "").toBe(status);
    expect(run.tickets).toHaveLength(count);
    expect(run.attempts).toBe(attempts);
    expect(run.events.filter(e => e.kind === "model")).toHaveLength(attempts + 1);
    expect(run.events.filter(e => e.kind === "fault").every(e => e.data.simulated === true)).toBe(true);
  }, 30_000);

  it("admits duplicate submissions once and serializes simultaneous delivery", async () => {
    const opts = { scenario: defaultScenario("none"), runId: randomUUID() };
    await Promise.all([allocateVerification(pool, opts), allocateVerification(pool, opts)]);
    await Promise.all([executeVerification(pool, opts), executeVerification(pool, opts)]);
    const [first, second] = await Promise.all([finishVerification(pool, opts.runId), finishVerification(pool, opts.runId)]);
    expect(first.status).toBe("passed");
    expect(second.tickets).toHaveLength(1);
    expect(second.events.filter(e => e.title === "Verification completed")).toHaveLength(1);
    await expect(allocateVerification(pool, { ...opts, source: "different" })).rejects.toThrow(/different verification/);
  }, 30_000);

  it("blocks an ambiguous interrupted attempt and never executes a cancelled run", async () => {
    const scenario = defaultScenario();
    const interrupted = await allocateVerification(pool, { scenario });
    await pool.query("UPDATE verification_runs SET stage='executing' WHERE id=$1", [interrupted]);
    await executeVerification(pool, { scenario, runId: interrupted });
    expect((await getVerificationRun(pool, interrupted))?.status).toBe("error");
    const cancelled = await allocateVerification(pool, { scenario });
    await cancelVerification(pool, cancelled);
    await executeVerification(pool, { scenario, runId: cancelled });
    expect(await finishVerification(pool, cancelled)).toMatchObject({ status: "cancelled", attempts: 0, tickets: [] });
  });

  it("classifies missing post-commit fault evidence as a verification infrastructure error", async () => {
    const scenario = defaultScenario();
    const runId = await allocateVerification(pool, { scenario });
    await executeVerification(pool, { scenario, runId });
    await pool.query("DELETE FROM verification_events WHERE run_id=$1 AND kind='fault'", [runId]);
    const run = await finishVerification(pool, runId);
    expect(run.error).toContain("fault delivery");
    expect(run.status).toBe("error");
    expect(run.assertions).toEqual([]);
  }, 30_000);
});

it('deduplicates two independent database clients delivering the same logical request concurrently', async () => {
  const { callTicketService } = await import('../../src/verification/service');
  const scenario = defaultScenario('none');
  const runId = await allocateVerification(pool, {scenario});
  await pool.query("UPDATE verification_runs SET stage='executing' WHERE id=$1", [runId]);
  // Independent leases ensure overlapping calls use distinct database transactions.
  const clients = await Promise.all([pool.connect(), pool.connect()]);
  const source = 'module.exports = ({subject,operationId}) => ({subject,idempotencyKey:operationId})';
  try {
    const receipts = await Promise.all(clients.map((client, i) =>
      callTicketService(client, runId, scenario, source, scenario.subject, i + 1, AbortSignal.timeout(15000))));
    expect(receipts[0].ok).toBe(true);
    expect(receipts[1]).toEqual(receipts[0]);
    const records = await pool.query('SELECT id FROM verification_tickets WHERE run_id=$1', [runId]);
    expect(records.rows).toEqual([{ id: receipts[0].ok && receipts[0].ticketId }]);
  } finally { for (const client of clients) client.release(); }
}, 30_000);


it("recovers an abandoned owner, preserves an active owner and can finish already executed evidence", async () => {
  const scenario = defaultScenario("none");
  const runId = await allocateVerification(pool, { scenario });
  const worker = await pool.connect();
  try {
    await worker.query("SELECT pg_advisory_lock(hashtextextended($1, 583))", [runId]);
    await worker.query("UPDATE verification_runs SET stage='executing' WHERE id=$1", [runId]);
    expect((await recoverVerification(pool, runId))?.status).toBe("running");
  } finally {
    await worker.query("SELECT pg_advisory_unlock(hashtextextended($1, 583))", [runId]);
    worker.release();
  }
  expect(await recoverVerification(pool, runId)).toMatchObject({ status: "error", tickets: [], attempts: 0 });
  const completed = await allocateVerification(pool, { scenario });
  await executeVerification(pool, { scenario, runId: completed });
  expect(await recoverVerification(pool, completed)).toMatchObject({ status: "passed", attempts: 1 });
  expect(await recoverVerification(pool, completed)).toMatchObject({ status: "passed", attempts: 1 });
}, 30_000);

it('keeps historical launches readable and rejects missing or changed runtime identity before guest execution', async () => {
  const { runtimeFingerprint } = await import('../../src/verification/runtime-identity');
  const { readBaselineSource } = await import('../../src/verification/guest');
  const source = await readBaselineSource();
  const current = await runtimeFingerprint(pool);
  expect(current).toMatch(/^[a-f0-9]{64}$/);
  expect(await runtimeFingerprint(pool)).toBe(current);
  for (const digest of [null, '0'.repeat(64), current]) {
    const scenario = defaultScenario('none');
    const runId = await allocateVerification(pool, {scenario, source});
    await pool.query('INSERT INTO verification_launches(run_id,source,runtime_hash) VALUES($1,$2,$3)', [runId, source, digest]);
    expect((await getVerificationRun(pool,runId))?.status).toBe('running');
    await executeVerification(pool, {scenario, source, runId});
    const trial = await finishVerification(pool, runId);
    if (digest === current) { expect(trial.status).toBe('passed'); continue; }
    expect(trial.status).toBe('error');
    expect(trial.error).toContain('fresh baseline');
    expect(trial.attempts).toBe(0);
    expect(trial.tickets).toEqual([]);
  }
}, 30_000);

it('requires a matching runtime at replay admission, including when reusing a proposal with another baseline', async () => {
  const { launch } = await import('../../src/verification/launch');
  const { readBaselineSource } = await import('../../src/verification/guest');
  const { runtimeFingerprint } = await import('../../src/verification/runtime-identity');
  const source = await readBaselineSource();
  const scenario = defaultScenario();
  const original = await runVerification(pool, {source, scenario});
  const paired = await runVerification(pool, {source, scenario});
  const candidateId = randomUUID();
  await pool.query('INSERT INTO verification_launches(run_id,source,runtime_hash) VALUES($1,$2,NULL),($3,$2,$4)',
    [original.id, source, paired.id, await runtimeFingerprint(pool)]);
  await pool.query("INSERT INTO verification_proposals(id,run_id,status,source,diff) VALUES($1,$2,'proposed',$3,'test diff')", [candidateId,original.id,source]);
  await expect(launch(pool,{candidateId,baselineId:paired.id})).rejects.toThrow('predates runtime fingerprints');
  await pool.query('UPDATE verification_launches SET runtime_hash=$2 WHERE run_id=$1', [original.id,'f'.repeat(64)]);
  await expect(launch(pool,{candidateId,baselineId:paired.id})).rejects.toThrow('different ticket service or runtime');
}, 30_000);
