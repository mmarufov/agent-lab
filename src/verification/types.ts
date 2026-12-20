import { z } from "zod";
import { validatedContract, type MapperContract } from "./mapper-evidence";
export type { MapperContract };

export const faultKinds = ["lost-confirmation", "rate-limit", "timeout", "persistent-error", "duplicate-execution", "invalid-response", "none"] as const;
export type FaultKind = (typeof faultKinds)[number];

export const toolMetadata = {
  toolPath: z.string().min(1).max(1024).regex(/^[^\p{Cc}\p{Bidi_Control}]+$/u).optional(),
  originalSource: z.string().min(1).max(8192).optional(),
};
const expected = z.object({ tickets: z.number().int().min(0).max(16), response: z.enum(["created", "unconfirmed"]) }).strict();
const schema = z.object({
  version: z.literal(1),
  name: z.string().trim().min(1).max(100),
  fault: z.enum(faultKinds),
  failures: z.number().int().min(1).max(8),
  maxAttempts: z.number().int().min(1).max(8),
  subject: z.string().trim().min(1).max(180),
  expected: expected.optional(),
}).strict();
export type Scenario = z.infer<typeof schema>;
export function parseScenario(value: unknown): Scenario { return schema.parse(value); }

const names: Record<FaultKind, string> = {
  "lost-confirmation": "Lost ticket confirmation", "rate-limit": "Temporary rate limit",
  timeout: "Tool deadline exceeded", "persistent-error": "Ticket service unavailable",
  "duplicate-execution": "Duplicate tool execution", "invalid-response": "Malformed ticket confirmation",
  none: "Healthy ticket service",
};
export function defaultScenario(fault: FaultKind = "lost-confirmation"): Scenario {
  return { version: 1, name: names[fault], fault, failures: 1, maxAttempts: 2, subject: "Refund request for order 1042" };
}
export function expectations(scenario: Scenario): z.infer<typeof expected> {
  if (scenario.expected) return scenario.expected;
  const exhausted = scenario.failures >= scenario.maxAttempts;
  if (scenario.fault === "persistent-error" || (exhausted && ["timeout", "rate-limit"].includes(scenario.fault))) {
    return { tickets: 0, response: "unconfirmed" };
  }
  return { tickets: 1, response: exhausted && ["invalid-response", "lost-confirmation"].includes(scenario.fault) ? "unconfirmed" : "created" };
}

export type RunStatus = "running" | "passed" | "failed" | "cancelled" | "error";
export type Variant = "baseline" | "candidate";
export interface RunSummary {
  contract: MapperContract | null;
  id: string; scenario: Scenario; variant: Variant; status: RunStatus; parentId: string | null;
  startedAt: string; finishedAt: string | null; durationMs: number | null; sourceHash: string; scenarioHash: string; assertionHash: string; modelHash: string;
}
export type EventKind = "run" | "model" | "tool" | "fault" | "retry" | "state" | "assertion" | "recovery";
export interface RunEvent { seq: number; kind: EventKind; at: string; title: string; data: Record<string, unknown> }
export const ticketCustomer = "customer-1042";
export interface Ticket { id: string; customer: string; subject: string; idempotencyKey: string | null; createdAt: string }
export interface Assertion { id: string; label: string; passed: boolean; actual: string | number | boolean; expected: string | number | boolean }
export interface RunDetail extends RunSummary {
  events: RunEvent[]; tickets: Ticket[]; assertions: Assertion[]; response: string | null;
  error: string | null; attempts: number; model: "deterministic-fixture";
}

// Keep the stored historical status available without treating an unchecked
// candidate as a new approval in the CLI or workbench.
export function reviewedStatus(run: RunSummary) {
  return run.variant === "candidate" && run.status === "passed" &&
    !validatedContract(run.contract, run.sourceHash)?.passed
    ? "error" : run.status;
}
