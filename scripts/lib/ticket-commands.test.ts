import { spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import { afterEach, expect, test, vi } from "vitest";
import { gradeMapperReceipts } from "../../src/verification/mapper-evidence";
import { defaultScenario, ticketCustomer, type RunEvent } from "../../src/verification/types";
import { verifyTicketOutcome } from "../../src/verification/verifier";
import { benchmark } from "./ticket-benchmark";
import { waitForTicket, type TicketRecord } from "./ticket-poll";

const candidateId = randomUUID();
const source = "synthetic repair";
const digest = (text: string) => createHash("sha256").update(text).digest("hex");

// Offline engine receipts for one lost confirmation. The candidate reuses
// the first ticket. Every production evidence check runs against the rows.
function record(parentId: string | null = null): TicketRecord {
  const candidate = !!parentId, id = randomUUID(), operationId = randomUUID();
  const scenario = defaultScenario();
  const { subject, fault, maxAttempts } = scenario;
  const sourceHash = digest(candidate ? source : "baseline"), checkerHash = digest("checker");
  const at = "2026-01-01T00:00:00Z";
  const receipts = [operationId, randomUUID(), operationId].map((key, i) => ({
    input: { operationId: key, subject, attempt: i === 2 ? 3 : 1 },
    request: { subject, idempotencyKey: key },
  }));
  const tickets = Array.from({ length: candidate ? 1 : 2 }, () => ({
    id: randomUUID(), customer: ticketCustomer, subject,
    idempotencyKey: candidate ? operationId : null, createdAt: at,
  }));
  const events: RunEvent[] = [];
  function add(kind: RunEvent["kind"], data: RunEvent["data"]) {
    events.push({ kind, data, title: kind, seq: events.length + 1, at });
  }
  add("run", { checkerHash, sourceHash, operationId, maxAttempts });
  for (const attempt of [1, 2]) {
    const common = { operationId, attempt, callId: "call-" + attempt };
    const ticket = tickets[candidate ? 0 : attempt - 1], ticketId = ticket.id;
    add("model", { ...common, decision: "createTicket", step: attempt, subject });
    if (attempt === 2) add("retry", { ...common, previousCallId: "call-1" });
    add("tool", { ...common, phase: "start", subject });
    add("state", { ...common, ...ticket, ticketId, action: candidate && attempt === 2 ? "reuse" : "commit" });
    if (attempt === 1) {
      add("fault", { ...common, fault, simulated: true, phase: "after-commit", ticketId });
      add("tool", { ...common, phase: "end", ok: false, reason: fault });
    } else {
      add("tool", { ...common, phase: "end", ok: true, ticketId });
      add("recovery", { ...common, ticketId });
    }
  }
  add("model", { operationId, callId: "call-3", step: 3, decision: "respond", subject });
  const response = "Created one support ticket (" + tickets.at(-1)!.id + ").";
  add("run", { response, ...(candidate && { mapperReceipts: receipts }) });
  const observations = { scenario, tickets, attempts: 2, events, response };
  return {
    run: {
      id, parentId, sourceHash, ...observations, assertions: verifyTicketOutcome(observations),
      runtimeHash: digest("runtime"), scenarioHash: digest(JSON.stringify(scenario)),
      modelHash: digest("model"), assertionHash: digest("verifier"),
      variant: candidate ? "candidate" : "baseline", status: candidate ? "passed" : "failed",
      startedAt: at, finishedAt: at, durationMs: 1, model: "deterministic-fixture", error: null,
      contract: candidate ? { checkerHash, sourceHash, ...gradeMapperReceipts(receipts) } : null,
    },
    candidateId: candidate ? candidateId : null,
    proposals: candidate ? [{ id: candidateId, source, status: "proposed" }] : [],
  };
}

function repeat(count: number, modify?: (base: TicketRecord, candidate: TicketRecord, index: number) => void) {
  const records = Array.from({ length: count }, (_, index) => {
    const base = record(), candidate = record(base.run.id);
    modify?.(base, candidate, index);
    return [base, candidate];
  }).flat();
  let next = 0;
  const calls: unknown[] = [];
  const request = async <T>(path: string, data?: unknown): Promise<T> => {
    const row = records[next];
    if (data) {
      calls.push(data);
      expect(path).toBe("/api/verification");
      return { id: row.run.id } as T;
    }
    expect(path).toBe("/api/verification/" + row.run.id);
    next++;
    return row as T;
  };
  const emit = vi.fn();
  return { records, calls, emit, run: () => benchmark([candidateId, String(count)], () => request, emit) };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

test("help and invalid benchmark arguments never construct a request", async () => {
  const connect = vi.fn(() => { throw Error("unexpected connection"); });
  const emit = vi.fn();
  for (const flag of ["-h", "--help"])
    expect(await benchmark([flag], connect, emit)).toBe(0);
  for (const args of [[], ["bad-id", "1"], ["--help", "1"], [candidateId, "1", "extra"],
    ...["0", "101", "1e2", "1.5", "01", "", " 1", "--help"].map(n => [candidateId, n])])
    await expect(benchmark(args, connect, emit)).rejects.toThrow(/Usage:/);
  expect(connect).not.toHaveBeenCalled();
  expect(emit).toHaveBeenCalledTimes(2);
});

test("only intact repeated evidence against the requested proposal earns success", async () => {
  const { records, calls, emit, run } = repeat(2);
  expect(await run()).toBe(0);
  expect(calls).toEqual([
    { scenario: defaultScenario() }, { candidateId, baselineId: records[0].run.id },
    { scenario: defaultScenario() }, { candidateId, baselineId: records[2].run.id },
  ]);
  expect(emit).toHaveBeenCalledTimes(2);
  expect(JSON.parse(emit.mock.calls[1][0])).toMatchObject({
    pair: 2, passed: true, baseline: { status: "failed" }, candidate: { status: "passed", contract: true },
  });
});

test("a verified but failing mapper contract returns a graded failure", async () => {
  const { run } = repeat(1, (_, { run }) => {
    const contract = run.contract!;
    contract.receipts[2].request.idempotencyKey = "changed";
    Object.assign(contract, gradeMapperReceipts(contract.receipts));
    run.status = "failed";
  });
  expect(await run()).toBe(1);
});

test("unmatched, unverified, fabricated or inconsistent evidence cannot pass", async () => {
  for (const field of ["runtimeHash", "assertionHash", "modelHash", "scenarioHash"] as const)
    await expect(repeat(1, (_, { run }) => { run[field] = digest("changed"); }).run()).rejects.toThrow(/Unmatched/);
  for (const change of [
    (r: TicketRecord) => { r.candidateId = randomUUID(); },
    (r: TicketRecord) => { r.proposals[0].source = "different"; },
    (r: TicketRecord) => { r.run.parentId = randomUUID(); },
    (r: TicketRecord) => { r.run.contract = null; },
    (r: TicketRecord) => { r.run.events.pop(); },
    (r: TicketRecord) => { r.run.assertions = []; },
    (r: TicketRecord) => { r.run.scenario.failures = 2; },
  ]) await expect(repeat(1, (_, candidate) => change(candidate)).run()).rejects.toThrow(/Unmatched/);
  await expect(repeat(2, (a, b, i) => {
    if (i) a.run.runtimeHash = b.run.runtimeHash = digest("different runtime");
  }).run()).rejects.toThrow(/Mixed/);
});

test("a terminal ticket response at expiry or later is rejected even before the timer runs", async () => {
  const row = record();
  let now = 0;
  vi.spyOn(performance, "now").mockImplementation(() => now);
  for (const elapsed of [179999, 180000, 200000]) {
    let signal: AbortSignal | undefined;
    const returned = waitForTicket(async <T>(_path: string, _data?: unknown, s?: AbortSignal) => {
      signal = s;
      now += elapsed;
      return row as T;
    }, row.run.id);
    if (elapsed < 180000) await expect(returned).resolves.toEqual(row);
    else await expect(returned).rejects.toThrow("Inspect the saved trial later at /verification/" + row.run.id);
    expect(signal?.aborted).toBe(elapsed >= 180000);
  }
});

test("one deadline cancels a pending GET and preserves its saved ID", async () => {
  vi.useFakeTimers();
  const id = randomUUID();
  const blocked = waitForTicket(<T>(_path: string, _body?: unknown, signal?: AbortSignal) =>
    new Promise<T>((_, reject) => signal!.addEventListener("abort", () => reject(signal!.reason))), id);
  const check = expect(blocked).rejects.toThrow("Timed out waiting for " + id);
  await vi.advanceTimersByTimeAsync(180000);
  await check;
  expect(vi.getTimerCount()).toBe(0);
});

test("polling reuses the signal and rejects a late response after sleeping", async () => {
  const row = record();
  const signals = new Set<AbortSignal | undefined>();
  let now = 0;
  vi.spyOn(performance, "now").mockImplementation(() => now);
  await expect(waitForTicket(async <T>(_path: string, _body?: unknown, signal?: AbortSignal) => {
    signals.add(signal);
    now = 179999;
    if (row.run.status === "running") { now = 180000; row.run.status = "passed"; }
    else row.run.status = "running";
    return row as T;
  }, row.run.id)).rejects.toThrow(/Timed out/);
  expect(signals.size).toBe(1);
  expect([...signals][0]?.aborted).toBe(true);
});

function invoke(script: string, args: string[], database = "") {
  const child = spawnSync(process.execPath, ["--import", "tsx", script, ...args], {
    env: { ...process.env, DATABASE_URL: database, LAB_BASE_URL: "invalid" },
    encoding: "utf8", timeout: 10000,
  });
  expect(child.error).toBeUndefined();
  expect(child.status, child.stdout + child.stderr).toBe(2);
  expect(child.stderr).toBe("");
  const envelope = JSON.parse(child.stdout);
  expect(envelope).toMatchObject({ version: 1, exitCode: 2, error: { message: expect.any(String) } });
  return envelope;
}

test("common flag placement cannot route experiment IDs to the database or ticket service", () => {
  const id = "exp-invalid";
  for (const command of ["inspect", "compare"]) {
    const ids = command === "inspect" ? [id] : [id, id];
    const expected = invoke("scripts/lab.ts", [command, ...ids, "--json"]);
    expect(expected.error.message).toContain("Invalid experiment ID");
    expect(invoke("scripts/lab.ts", [command, "--json", ...ids])).toEqual(expected);
    expect(invoke("scripts/lab.ts", ["--json", command, ...ids])).toEqual(expected);
  }
  expect(invoke("scripts/lab.ts", ["inspect", "--case", "one", "--json", id]).error.message)
    .toContain("Invalid experiment ID");
}, 20000);

test("database and ticket error envelopes are stable across namespaces and missing or malformed configuration", () => {
  for (const database of ["", "postgres://[bad"]) {
    const expected = invoke("scripts/lab.ts", ["evaluate", "latest", "--json"], database);
    expect(expected.command).toBe("evaluate");
    expect(expected.error.message).toMatch(database ? /Invalid URL/ : /DATABASE_URL/);
    expect(invoke("scripts/lab.ts", ["db", "evaluate", "--json", "latest"], database)).toEqual(expected);
    expect(invoke("packages/lab/src/cli.ts", ["evaluate", "--json", "latest"], database)).toEqual(expected);
  }
  expect(invoke("scripts/lab.ts", ["tickets", "compare", "--json", candidateId, randomUUID()]))
    .toEqual(invoke("scripts/lab.ts", ["compare", "--json", candidateId, randomUUID()]));
  expect(invoke("scripts/lab.ts", ["review", "--json", "latest"]).error.message).toContain("DATABASE_URL");
  expect(invoke("scripts/lab.ts", ["db", "init", "--json", "extra"]).error.message).toContain("Invalid database command");
}, 30000);
