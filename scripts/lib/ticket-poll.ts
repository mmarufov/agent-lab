import { performance } from "node:perf_hooks";
import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import type { localHttp } from "../../src/verification/local-http";
import type { RunDetail } from "../../src/verification/types";
import type { Proposal } from "../../src/verification/proposals";

export type TicketRecord = {
  run: RunDetail & { runtimeHash: string | null };
  candidateId: string | null;
  proposals: Pick<Proposal, "id" | "source" | "status">[];
};

export async function loadTicket(request: ReturnType<typeof localHttp>, id: string, signal?: AbortSignal) {
  const record = await request<TicketRecord>("/api/verification/" + z.uuid().parse(id), undefined, signal);
  if (record.run.id !== id.toLowerCase()) throw Error("Received a different ticket trial for " + id);
  return record;
}

// The three minutes start after admission. Expiry wins a tie, including
// when a synchronous response or JSON parse delays the timer callback.
export async function waitForTicket(request: ReturnType<typeof localHttp>, id: string) {
  const timeout = 180_000;
  const deadline = performance.now() + timeout;
  const expired = Error("Timed out waiting for " + id + ". Inspect the saved trial later at /verification/" + id + ".");
  const controller = new AbortController();
  const { signal } = controller;
  const timer = setTimeout(() => controller.abort(expired), timeout);
  function check() {
    if (performance.now() >= deadline) controller.abort(expired);
    signal.throwIfAborted();
  }
  try {
    for (;;) {
      check();
      const record = await loadTicket(request, id, signal);
      check();
      if (record.run.status !== "running") return record;
      await delay(Math.min(300, Math.max(1, deadline - performance.now())), undefined, { signal });
    }
  } catch (error) {
    check();
    throw error;
  } finally {
    clearTimeout(timer);
  }
}
