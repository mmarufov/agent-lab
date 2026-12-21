# Test JavaScript agents with a local model

To inspect recorded Vercel AI SDK runs on Node 24, use `agent-lab demo --framework vercel-ai --out ci.html --bundle study`. Open the report and run `agent-lab usage study/efficiency/validation` to see which model calls changed. This offline replay needs no SDK install or model.

## Live requirements

Use this path to compare the same agent before and after changing its instructions, graph or tools. Agent Lab runs your JavaScript SDK in a fresh macOS sandbox. A host recorder sends each model turn to a trusted, cloud-disabled [Ollama chat server](https://docs.ollama.com/api/chat) on loopback. You need Node 24, macOS with sandbox-exec, and an installed local GGUF chat model with at least 8,192 tokens of context. Choose a tool-capable model for tool tests. No cloud API key or account is needed.

## Try a starter

Choose `langgraph`, `openai-agents` or `vercel-ai`. Use a fresh directory and replace `qwen3:latest` with a model from `ollama list`.

```sh
agent-lab init --framework langgraph support
cd support
npm install --ignore-scripts --no-audit --no-fund
agent-lab start --entry agent.mjs --candidate candidate.mjs \
  --hypothesis "Prioritize the requested action" \
  --model qwen3:latest --objective reliability
```

Inspect `.agent-lab/setup/review.html` and the evidence in `.agent-lab/setup/evidence`. The three synthetic cases exercise the integration. Expect either a hold or a rejection on development data. Use your own independently labeled cases and unseen groups before trusting a change. The OpenClaw calendar study has a separate setup via `agent-lab init --framework openclaw calendar`.

## Connect an existing project

Run from the project root. The entry must be one ES module. It can import installed packages from a real local `node_modules` directory. Keep a package-lock.json, pnpm-lock.yaml or yarn.lock. Avoid linked workspaces, remote tools and relative imports. Bundle local application code first if necessary, keeping SDK packages external. Review dependencies and keep secrets outside the dependency tree. The guest gets read access to that entire tree.

| Framework flag | Tested starter packages | Entry contract |
| --- | --- | --- |
| `langgraph` | `@langchain/langgraph@1.8.1`, `@langchain/core@1.5.6`, `@langchain/openai@1.9.0` | Export a compiled [StateGraph](https://docs.langchain.com/oss/javascript/langgraph/quickstart) as `graph`. It receives a messages state. Use `ChatOpenAI` with `model: process.env.AGENT_LAB_MODEL` and `configuration: {baseURL: process.env.OPENAI_BASE_URL}`. |
| `openai-agents` | `@openai/agents@0.24.0` | Export an `Agent` as `agent`. Leave model selection to the [runner and model provider](https://openai.github.io/openai-agents-js/guides/models/). The runner supplies the pinned model and disables tracing. |
| `vercel-ai` | `ai@7.1.15`, `@ai-sdk/openai@4.0.141` | Export a ToolLoopAgent as `agent` or use `generateText` as below. Select [Chat Completions](https://ai-sdk.dev/providers/ai-sdk-providers/openai) explicitly. |

All starters include `zod@4.6.7`. A default export also works. A function export named `run` receives the input and a local connection object. For example, this file can serve as `agent.mjs`.

```js
import { generateText } from "ai";
import { createOpenAI } from "@ai-sdk/openai";

export async function run(input, { model, baseURL, apiKey }) {
  const provider = createOpenAI({ baseURL, apiKey });
  const result = await generateText({
    model: provider.chat(model),
    system: "Reply BILLING for invoices. Otherwise reply OTHER.",
    prompt: input,
    maxRetries: 0,
  });
  return result.text;
}
```

Prepare `agent-lab.cases.json` with exact answers. If every case must use an invoice lookup tool, add `"requiredTools": ["lookup"]` at the top level alongside `allowedAnswers`. Each named tool must have a matching result sent back to the model in every trial. Omit this field for the simple router above.

```json
{
  "task": "Route support requests",
  "allowedAnswers": ["BILLING", "OTHER"],
  "cases": [
    {"id": "payment", "input": "Can you resend my invoice?", "expected": "BILLING"},
    {"id": "login", "input": "I cannot log in.", "expected": "OTHER"}
  ]
}
```

```sh
agent-lab setup --entry agent.mjs --framework vercel-ai --model qwen3:latest
agent-lab doctor --config .agent-lab/setup/lab.json
AGENT_LAB_TRUST_DIGEST=REVIEWED_DIGEST agent-lab run --variant base --split dev
```

Review the generated host adapter and grader before executing. The static preview lists executable files and planned attempts. Replace `REVIEWED_DIGEST` after [review](trust.md). The adapter checks the installation and model identity when execution starts. The first run tests whether the SDK and model can actually complete a conversation. Edit `.agent-lab/setup/candidate.mjs` and the hypothesis in `.agent-lab/setup/lab.json`. Repeat the preview, review the changed settings and run `AGENT_LAB_TRUST_DIGEST=NEW_REVIEWED_DIGEST agent-lab iterate --split dev --out review.html`. Use a fresh `--name` for another snapshot.

## What the evidence means

- The sandbox receives a fresh local bearer token, an isolated home and permission to connect only to this attempt's recorder. The recorder never forwards authorization headers. Keep private attempt files local. They can contain prompts, tool data and replies.
- Use one non-streaming text Chat Completions conversation, up to six serial model calls. Start with optional system instructions and the exact case text in a single user message. Preserve tool history and return the final model text unchanged. Other providers, independent second conversations, custom sampling, Responses API, multimodal inputs and postprocessed answers require a custom adapter.
- The recorder requests a context of 8,192 tokens, 512 output tokens, temperature 0.2 and thinking off. The native JSON payload must fit 7,000 UTF-8 bytes per turn, including tool definitions and prior messages. The recorder reconciles each model response and token count, matching tool IDs, names and arguments with the next request. The installed SDK manifests and lockfile digests contribute to runtime identity. Local edits inside installed package code can escape this check. Use a clean locked install.
- A tool record proves the model requested that function and the guest sent a result back. Blank responses and known SDK error envelopes fail the required tool check. The recorder cannot verify a tool's internal success, detect every application error embedded in text or prove a database write. Check external state separately with a trusted host verifier. Results apply to this local model and setup.

## Repeat the SDK integration tests from a checkout

On macOS, point `AGENT_LAB_SDK_ROOT` at an independent npm project containing all seven packages above. From the Agent Lab source root, run `AGENT_LAB_SDK_ROOT=/absolute/path/to/project node node_modules/vitest/vitest.mjs run tests/experiments/framework.test.ts`. The opt-in matrix runs each real SDK with and without tools against a loopback protocol double. It checks execution and accounting without measuring model quality. The default suite needs no extra installation.
