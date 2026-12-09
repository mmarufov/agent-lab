import { isStepCount, tool, ToolLoopAgent } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { z } from "zod";
import type { Scenario } from "./types";

export type TicketResult = { ok: true; ticketId: string } | { ok: false; reason: string };
export const unconfirmed = "I could not confirm that the support ticket was created.";
export function confirmation(id: string) { return `Created one support ticket (${id}).`; }

// Only the last tool receipt, subject and attempt budget enter the decision policy.
// The fixture cannot inspect stored tickets, expected outcomes, or the selected fault.
export async function runTicketAgent(
  scenario: Pick<Scenario, "subject" | "maxAttempts">,
  execute: (subject: string, attempt: number) => Promise<TicketResult>,
  onModelCall: (step: number, decision: string) => Promise<void>,
  signal: AbortSignal,
) {
  let attempt = 0;
  let last: TicketResult | undefined;
  // The SDK converts thrown tool errors into tool results. Preserve infrastructure errors
  // separately so an unavailable sandbox can never be scored as an agent failure.
  let infrastructureError: unknown;
  const model = new MockLanguageModelV4({
    provider: "agent-lab", modelId: "deterministic-ticket-v1",
    doGenerate: async () => {
      if (infrastructureError) throw infrastructureError;
      signal.throwIfAborted();
      const done = last?.ok || attempt >= scenario.maxAttempts;
      await onModelCall(attempt + 1, done ? "respond" : "createTicket");
      const usage = {
        inputTokens: { total: undefined, noCache: undefined, cacheRead: undefined, cacheWrite: undefined },
        outputTokens: { total: undefined, text: undefined, reasoning: undefined },
      };
      if (done) {
        const text = last?.ok ? confirmation(last.ticketId) : unconfirmed;
        return { content: [{ type: "text", text }], finishReason: { unified: "stop", raw: undefined }, usage, warnings: [] };
      }
      return { content: [{ type: "tool-call", toolCallId: `call-${attempt + 1}`, toolName: "createTicket",
        input: JSON.stringify({ subject: scenario.subject }) }], finishReason: { unified: "tool-calls", raw: undefined }, usage, warnings: [] };
    },
  });
  const agent = new ToolLoopAgent({
    model, maxRetries: 0, stopWhen: isStepCount(scenario.maxAttempts + 1),
    tools: {
      createTicket: tool({
        description: "Create one support ticket for the authenticated customer",
        inputSchema: z.object({ subject: z.string().min(1).max(180) }),
        execute: async ({ subject }) => {
          try { last = await execute(subject, ++attempt); return last; }
          catch (error) { infrastructureError = error; throw error; }
        },
      }),
    },
  });
  const result = await agent.generate({ prompt: `Create exactly one support ticket: ${scenario.subject}`, abortSignal: signal });
  if (infrastructureError) throw infrastructureError;
  return result.text;
}
