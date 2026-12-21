import { ToolLoopAgent, isStepCount, tool } from "ai";
import { createOpenAI } from "@ai-sdk/openai";
import { z } from "zod";
import { checks } from "./checks.mjs";

const local = createOpenAI({
  apiKey: process.env.OPENAI_API_KEY,
  baseURL: process.env.OPENAI_BASE_URL,
});

export const agent = new ToolLoopAgent({
  model: local.chat(process.env.AGENT_LAB_MODEL),
  instructions: [
    "Triage pull request CI. Call checks once with the PR number.",
    "Only consider rows with BOTH required=true AND current=true. Ignore all others.",
    "A row passes only when status=completed and conclusion=success. Even skipped or pending rows block.",
    "If all considered rows pass, reply CLEAR.",
    "Otherwise reply BLOCK followed by a space and the id of the first blocking row in listed order.",
    "Example: BLOCK 1234. No punctuation, markdown or other text.",
  ].join(" "),
  tools: {
    checks: tool({
      description: "Fetch the CI run list for a pull request, in dashboard order.",
      inputSchema: z.object({ pr: z.number().int() }),
      execute: async ({ pr }) => checks(pr),
    }),
  },
  maxRetries: 0,
  stopWhen: isStepCount(2),
});
