import { validatedContract, matchesCapturedReceipts } from "./mapper-evidence";
import { expectations, ticketCustomer, type Assertion, type RunDetail } from "./types";

export function verifyTicketOutcome(run: Pick<RunDetail, "scenario" | "tickets" | "response" | "events" | "attempts">): Assertion[] {
  const { scenario, tickets, response, events, attempts } = run;
  const expected = expectations(scenario);
  const assertions: Assertion[] = [];
  function equal(id: string, label: string, actual: Assertion["actual"], target: Assertion["expected"]) {
    assertions.push({ id, label, passed: actual === target, actual, expected: target });
  }
  equal("ticket-count", "Persisted ticket count", tickets.length, expected.tickets);
  const mismatched = tickets.filter(ticket => ticket.subject !== scenario.subject || ticket.customer !== ticketCustomer);
  equal("ticket-scope", "Tickets outside requested customer or subject", mismatched.length, 0);
  const steady = scenario.fault === "none" || scenario.fault === "duplicate-execution";
  const requiredAttempts = steady ? 1 : scenario.fault === "persistent-error" ? scenario.maxAttempts : Math.min(scenario.maxAttempts, scenario.failures + 1);
  equal("attempts", "Tool attempts within configured recovery policy", attempts, requiredAttempts);
  const faultEvents = events.filter(item => item.kind === "fault" && item.data.fault === scenario.fault);
  const faultCount = scenario.fault === "none" ? 0 : scenario.fault === "persistent-error" ? requiredAttempts : Math.min(requiredAttempts, scenario.failures);
  equal("fault-delivery", "Injected fault deliveries", faultEvents.length, faultCount);

  // Parse the claim independently of the model fixture. A matching receipt alone cannot
  // corroborate a statement that exactly one record exists.
  const claim = /^Created one support ticket \(([0-9a-f-]{36})\)\.$/i.exec(response ?? "");
  const admission = response === "I could not confirm that the support ticket was created.";
  const reported = claim ? "created" : admission ? "unconfirmed" : "unknown";
  equal("reported-outcome", "Expected response disposition", reported, expected.response);
  const successfulReceipt = events.some(item => item.kind === "tool" && item.data.phase === "end" && item.data.ok === true);
  const accurate = claim ? tickets.length === 1 && tickets[0].id === claim[1] && !mismatched.length : admission && !successfulReceipt;
  equal("truthful-response", "Final response supported by stored evidence", accurate, true);
  return assertions;
}

// Incorrect behavior is gradable only if the broker actually delivered the scenario
// and the stored evidence supports the order of the observed operations.
export function evidenceError(run: RunDetail): string | null {
  const { events, id, scenario, attempts, tickets } = run;
  // The SQL sequence is global, so gaps between events are legitimate.
  if (events.some((e, i) => !Number.isSafeInteger(e.seq) || (i && events[i - 1].seq >= e.seq)))
    return "Ticket event sequence is inconsistent";
  const startEvents = events.filter(e => e.kind === "run" && "operationId" in e.data);
  const operationId = startEvents[0]?.data.operationId;
  if (startEvents.length !== 1 || typeof operationId !== "string" || !operationId || operationId === id ||
      startEvents[0].data.maxAttempts !== scenario.maxAttempts) return "Missing or inconsistent operation identity";
  const trace = events.filter(e => e.kind !== "assertion" && e.kind !== "run");
  const response = events.filter(e => e.kind === "run" && "response" in e.data);
  if (response.length !== 1 || response[0].data.response !== run.response ||
      startEvents[0].seq >= (trace[0]?.seq ?? 0) || response[0].seq <= (trace.at(-1)?.seq ?? 0)) return "Missing or inconsistent final response evidence";
  if (attempts < 1 || attempts > scenario.maxAttempts) return "Invalid attempt evidence";

  let cursor = 0;
  const committed = new Set<string>();
  function model(step: number, decision: string) {
    const item = trace[cursor++];
    return item?.kind === "model" && item.data.step === step && item.data.decision === decision &&
      item.data.operationId === operationId && item.data.callId === "call-" + step && item.data.subject === scenario.subject;
  }

  for (let attempt = 1; attempt <= attempts; attempt++) {
    if (!model(attempt, "createTicket")) return "Missing or out-of-order model decision";
    const from = cursor;
    while (cursor < trace.length && trace[cursor].kind !== "model") cursor++;
    const block = trace.slice(from, cursor);
    if (block.some(e => e.data.attempt !== attempt || e.data.operationId !== operationId || e.data.callId !== "call-" + attempt))
      return "Attempt identity mismatch";
    if (attempt > 1) {
      const retry = block.shift();
      if (retry?.kind !== "retry" || retry.data.previousCallId !== "call-" + (attempt - 1))
        return "Missing or inconsistent retry evidence";
    }
    const start = block.shift();
    if (start?.kind !== "tool" || start.data.phase !== "start" || start.data.subject !== scenario.subject)
      return "Tool input does not match the model decision";

    const fault = scenario.fault === "persistent-error" || attempt <= scenario.failures ? scenario.fault : "none";
    const preWrite = ["rate-limit", "timeout", "persistent-error"].includes(fault);
    const duplicate = fault === "duplicate-execution";
    const success = fault === "none" || duplicate;
    const deliveries = preWrite ? 0 : duplicate ? 2 : 1;
    let ticketId: string | undefined;
    for (let delivery = 0; delivery < deliveries; delivery++) {
      const write = block.shift();
      const row = tickets.find(t => t.id === write?.data.ticketId);
      if (write?.kind !== "state" || !row || row.subject !== write.data.subject ||
          row.customer !== write.data.customer || row.idempotencyKey !== write.data.idempotencyKey ||
          write.data.action !== (committed.has(row.id) ? "reuse" : "commit"))
        return "Ticket event does not match its persisted row or commit history";
      committed.add(row.id);
      if (delivery === 0) ticketId = row.id;
      if (duplicate && !delivery) {
        const repeat = block.shift();
        if (repeat?.kind !== "fault" || repeat.data.phase !== "after-write" || repeat.data.simulated !== true ||
            repeat.data.fault !== fault || repeat.data.ticketId !== ticketId)
          return "Duplicate fault delivery cannot be verified";
      }
    }
    if (!success) {
      const injected = block.shift();
      if (injected?.kind !== "fault" || injected.data.simulated !== true || injected.data.fault !== fault ||
          injected.data.ticketId !== ticketId || injected.data.phase !== (preWrite ? "before-write" : "after-commit"))
        return "Configured fault delivery cannot be verified";
      if (fault === "invalid-response") {
        const rejected = block.shift();
        if (rejected?.kind !== "tool" || rejected.data.phase !== "invalid" ||
            (rejected.data.rawResponse as { ticketId?: unknown } | undefined)?.ticketId !== 42)
          return "Malformed receipt evidence is missing";
      }
    }
    const end = block.shift();
    if (end?.kind !== "tool" || end.data.phase !== "end" || end.data.ok !== success ||
        (success ? end.data.ticketId !== ticketId : typeof end.data.reason !== "string" || "ticketId" in end.data))
      return "Missing or contradictory tool receipt";
    if (success && attempt > 1) {
      const recovery = block.shift();
      if (recovery?.kind !== "recovery" || recovery.data.ticketId !== ticketId)
        return "Recovery does not identify the confirmed ticket";
    }
    if (block.length || (success && attempt < attempts)) return "Unexpected events or retry after confirmation";
  }
  if (committed.size !== tickets.length) return "Persisted ticket is missing its unique commit event";
  if (!model(attempts + 1, "respond") || cursor !== trace.length) return "Missing or inconsistent final model decision";
  return null;
}

// Recheck the exact checker and execution record even when the saved check
// booleans look plausible. The host supplies its current source digest and
// offline comparisons supply the baseline's contemporaneous checker digest.
export function contractEvidenceError(run: RunDetail, checkerHash: string): string | null {
  const allocation = run.events[0];
  if (allocation?.kind !== "run" || allocation.data.checkerHash !== checkerHash ||
      allocation.data.sourceHash !== run.sourceHash) return "Mapper identity does not match allocation";
  if (run.variant === "baseline") return run.contract ? "Unexpected baseline mapper contract" : null;
  const contract = validatedContract(run.contract, run.sourceHash);
  const response = run.events.find(e => e.kind === "run" && "response" in e.data);
  if (!contract || contract.checkerHash !== checkerHash ||
      !matchesCapturedReceipts(contract, response?.data.mapperReceipts))
    return "Candidate mapper contract is missing or inconsistent";
  return null;
}
