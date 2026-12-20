import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPool } from "@agent-lab/lab/database";
import { migrate } from "@agent-lab/lab/migrate";
import { allocateVerification, cancelVerification, executeVerification, finishVerification, getVerificationRun, recoverVerification, runVerification } from "../../src/verification/core";
import { defaultScenario, parseScenario, type FaultKind } from "../../src/verification/types";
import { validatedContract } from "../../src/verification/mapper-evidence";
import { matchedTicketPair } from "../../src/verification/compare";
import { evidenceError, verifyTicketOutcome } from "../../src/verification/verifier";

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
    expect(repaired.contract).toMatchObject({sourceHash: repaired.sourceHash, passed: true});
    expect(evidenceError(repaired)).toBeNull();
    const runtimeHash = "a".repeat(64);
    const before = { ...baseline, runtimeHash }, after = { ...repaired, runtimeHash };
    expect(matchedTicketPair(before, after)).toBe(true);
    for (const mutation of ["subject", "first", "retry", "collision", "attempt", "operation", "subject identity",
      "swapped", "label", "extra", "source", "checker", "swapped receipt key", "missing"]) {
      const copy = structuredClone(after);
      const contract = copy.contract!;
      const [a, b, retry] = contract.receipts;
      switch (mutation) {
        case "subject": a.request.subject = "wrong"; break;
        case "first": delete a.request.idempotencyKey; break;
        case "retry": retry.request.idempotencyKey = "different"; break;
        case "collision": b.request.idempotencyKey = a.request.idempotencyKey; break;
        case "attempt": retry.input.attempt = 1; break;
        case "operation": retry.input.operationId = randomUUID(); break;
        case "subject identity": b.input.subject = b.request.subject = "elsewhere"; break;
        case "swapped": contract.receipts = [b, a, retry]; break;
        case "label": contract.checks.reverse(); break;
        case "extra": contract.receipts.push(a); break;
        case "source": contract.sourceHash = "1".repeat(64); break;
        case "checker": contract.checkerHash = "2".repeat(64); break;
        case "swapped receipt key": b.request.idempotencyKey = "still-distinct"; break;
        case "missing": contract.receipts.length = 0; break;
      }
      expect(contract.passed && contract.checks.every(check => check.passed)).toBe(true);
      if (mutation !== "checker" && mutation !== "swapped receipt key") {
        expect(validatedContract(contract, copy.sourceHash), mutation).toBeNull();
      }
      expect(matchedTicketPair(before, copy), mutation).toBe(false);
    }
    const changedCapture = structuredClone(after);
    delete changedCapture.events.find(e => "mapperReceipts" in e.data)!.data.mapperReceipts;
    expect(matchedTicketPair(before, changedCapture)).toBe(false);
    expect(matchedTicketPair(before, {...after, contract: null})).toBe(false);
    expect(matchedTicketPair({...before,runtimeHash:null}, {...after,runtimeHash:null})).toBe(false);
    expect(matchedTicketPair(before, {...after, parentId: randomUUID()})).toBe(false);
    expect(matchedTicketPair(before, {...after, runtimeHash:"b".repeat(64)})).toBe(false);
    for (const kind of ["model", "retry", "recovery", "state", "tool"]) {
      const truncated = {...after, events: after.events.filter(e => e.kind !== kind)};
      expect(evidenceError(truncated), kind).toBeTruthy();
      expect(matchedTicketPair(before, truncated)).toBe(false);
    }
    const starts = structuredClone(after);
    for (const e of starts.events) if (e.kind === "tool" && e.data.phase === "start") e.data.subject = "another subject";
    expect(evidenceError(starts)).toContain("Tool input");
    const blocks = structuredClone(after);
    const i = blocks.events.findIndex(e => e.kind === "model" && e.data.step === 1);
    const j = blocks.events.findIndex(e => e.kind === "model" && e.data.step === 2);
    const k = blocks.events.findIndex(e => e.kind === "model" && e.data.step === 3);
    const events = blocks.events;
    blocks.events = [...events.slice(0,i), ...events.slice(j,k), ...events.slice(i,j), ...events.slice(k)];
    blocks.events.forEach((e,n) => e.seq = n + 1);
    expect(evidenceError(blocks)).toContain("model");
    const wrongClaim = { ...after, response: "Created one support ticket (" + randomUUID() + ")." };
    expect(verifyTicketOutcome(wrongClaim).filter(a => !a.passed).map(a => a.id)).toEqual(["truthful-response"]);
    await expect(allocateVerification(pool, { ...opts, scenario: { ...scenario, expected: { tickets: 2, response: "created" } } })).rejects.toThrow(/identical/);
    const wrongCustomer = { ...repaired, tickets: repaired.tickets.map(t => ({ ...t, customer: "another-customer" })) };
    expect(verifyTicketOutcome(wrongCustomer).find(c => c.id === "ticket-scope")?.passed).toBe(false);
  }, 45_000);

  it("fails closed if stored probe keys contradict positive checks before grading", async () => {
    const scenario = defaultScenario("none");
    const baseline = await runVerification(pool, { scenario });
    const opts = {
      scenario, parentId: baseline.id, variant: "candidate" as const,
      source: "module.exports = ({subject,operationId}) => ({subject,idempotencyKey:operationId})",
    };
    const runId = await allocateVerification(pool, opts);
    await executeVerification(pool, { ...opts, runId });
    const { rows } = await pool.query(`UPDATE verification_runs SET mapper_contract = jsonb_set(
      mapper_contract, '{receipts,1,request,idempotencyKey}', mapper_contract #> '{receipts,0,request,idempotencyKey}')
      WHERE id=$1 RETURNING mapper_contract`, [runId]);
    expect(rows[0].mapper_contract.passed).toBe(true);
    expect(await finishVerification(pool, runId)).toMatchObject({ status: "error", assertions: [], contract: null });
  }, 45_000);

  it("blocks a subject key even on a passing control and fails closed if the contract disappears", async () => {
    const scenario = defaultScenario("none");
    const baseline = await runVerification(pool, {scenario});
    expect(baseline.status).toBe("passed");
    const source = "module.exports = ({subject}) => ({subject,idempotencyKey:subject})";
    const opts = { scenario, variant: "candidate" as const, source, parentId: baseline.id };
    const bad = await runVerification(pool, opts);
    expect(bad.assertions).toHaveLength(6);
    expect(bad.assertions.every(check => check.passed)).toBe(true);
    expect(bad.contract?.checks.map(c => c.passed)).toEqual([true, true, false]);
    expect(bad.status).toBe("failed");
    const runId = await allocateVerification(pool, opts);
    await executeVerification(pool, { ...opts, runId });
    await pool.query("UPDATE verification_runs SET mapper_contract=NULL WHERE id=$1", [runId]);
    expect(await finishVerification(pool, runId)).toMatchObject({ status: "error", assertions: [] });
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
  const operationId = randomUUID();
  const clients = await Promise.all([pool.connect(), pool.connect()]);
  const source = 'module.exports = ({subject,operationId}) => ({subject,idempotencyKey:operationId})';
  try {
    const receipts = await Promise.all(clients.map((client, i) =>
      callTicketService(client, runId, scenario, source, scenario.subject, i + 1, AbortSignal.timeout(15000), operationId)));
    expect(receipts[0].ok).toBe(true);
    expect(receipts[1]).toEqual(receipts[0]);
    const other = await callTicketService(clients[0], runId, scenario, source, scenario.subject, 1, AbortSignal.timeout(15000), randomUUID());
    expect(other).not.toEqual(receipts[0]);
    const late = await callTicketService(clients[0], runId, scenario, source, scenario.subject, 3, AbortSignal.timeout(15000), operationId);
    expect(late).toEqual(receipts[0]);
    await expect(callTicketService(clients[0], runId, scenario, source, "changed", 4, AbortSignal.timeout(15000), operationId)).rejects.toThrow("different request");
    const records = await pool.query('SELECT id FROM verification_tickets WHERE run_id=$1', [runId]);
    expect(records.rows).toHaveLength(2);
    expect(records.rows).toEqual(expect.arrayContaining([receipts[0], other].map(r => ({id: r.ok && r.ticketId}))));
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
  const incomplete = await allocateVerification(pool, {source, scenario});
  await expect(launch(pool,{candidateId,baselineId:incomplete})).rejects.toThrow("completed, graded baselines");
  const unfinishedProposal = randomUUID();
  await pool.query("INSERT INTO verification_proposals(id,run_id,status,source,diff) VALUES($1,$2,'proposed',$3,'test diff')", [unfinishedProposal,incomplete,source]);
  await expect(launch(pool,{candidateId:unfinishedProposal,baselineId:paired.id})).rejects.toThrow("completed, graded baselines");
  await expect(launch(pool,{candidateId,baselineId:paired.id})).rejects.toThrow('predates runtime fingerprints');
  await pool.query('UPDATE verification_launches SET runtime_hash=$2 WHERE run_id=$1', [original.id,'f'.repeat(64)]);
  await expect(launch(pool,{candidateId,baselineId:paired.id})).rejects.toThrow('different ticket service or runtime');
}, 30_000);
