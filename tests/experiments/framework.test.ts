import { once } from "node:events";
import { createServer } from "node:http";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  frameworkAdapter,
  frameworkExamples,
  type Framework,
} from "../../packages/cli/src/framework-template";
import { ollamaAdapter } from "../../packages/cli/src/ollama-template";
import { execute, type Guest } from "../../packages/runner/src/sandbox";
import { verifyTrace, traceSchema } from "../../packages/runner/src/trace";

// The recorder always points at this loopback protocol double. A separate,
// opt-in matrix exercises the same path with the real installed SDKs.
const scratch =
  process.env.RUNNER_TEMP ||
  (existsSync("../.context/tmp") ? resolve("../.context/tmp") : tmpdir());
const sdkProject = process.env.AGENT_LAB_SDK_ROOT;
const model = {
  name: "local:latest",
  digest: "f".repeat(64),
  details: { format: "gguf" },
  context_length: 8192,
};
const source = "L0001 Invoice\nL0002 A101\n";
const input = "Invoice\nA101\n";
const supported = process.platform === "darwin";
const seen: string[] = [];
let root: string;
let port: number;
let fault = "";
let server: ReturnType<typeof createServer>;

beforeEach(async () => {
  root = realpathSync(mkdtempSync(join(scratch, "framework-")));
  seen.length = 0;
  fault = "";
  server = createServer(async (req, res) => {
    let text = "";
    for await (const part of req) text += part;
    const request = text ? JSON.parse(text) : {};
    const lookup =
      request.tools?.length && !request.messages.some((m: { role: string }) => m.role === "tool");
    if (req.url === "/api/chat" && request.messages.length)
      seen.push(JSON.stringify({ request, headers: req.headers }));
    const message = lookup
      ? {
          role: "assistant",
          content: fault === "preamble" ? "Checking invoice." : "",
          tool_calls: [{ function: { name: "lookup", arguments: { code: "A101" } } }],
        }
      : { role: "assistant", content: "BILLING" };
    const replies: Record<string, unknown> = {
      "/api/version": { version: "1.0.0" },
      "/api/tags": { models: [model] },
      "/api/ps": { models: [model] },
      "/api/show": {
        details: model.details,
        model_info: { "general.architecture": "local", "local.context_length": 8192 },
      },
      "/api/chat": request.messages?.length
        ? {
            model: model.name,
            done: true,
            done_reason: "stop",
            message,
            prompt_eval_count: 123,
            prompt_eval_cached_count: fault === "cache" ? 124 : 25,
            eval_count: 4,
          }
        : { model: model.name, done: true, done_reason: "load", message: { content: "" } },
    };
    const body = JSON.stringify(replies[req.url ?? ""]);
    if (request.messages?.length && fault === "encoding") {
      // Both would decode as U+FFFD without strict byte validation. Split
      // the legal character over two HTTP chunks.
      const [head, tail] = body.split("BILLING");
      res.write(head);
      if (seen.length === 1) {
        res.write(Buffer.from([0xef]));
        res.write(Buffer.from([0xbf, 0xbd]));
      } else res.write(Buffer.from([0xff]));
      res.end(tail);
      return;
    }
    res.end(body);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw Error("Missing local provider address");
  port = address.port;
});

afterEach(() => {
  vi.restoreAllMocks();
  server.close();
  server.closeAllConnections();
  rmSync(root, { recursive: true, force: true });
});

it("distinguishes a valid split replacement character from invalid local model bytes", async () => {
  fault = "encoding";
  const path = join(root, "prompt.mjs");
  writeFileSync(path, ollamaAdapter);
  const adapter = await import(/* @vite-ignore */ pathToFileURL(path).href);
  const settings = { model: model.name, port };
  const code = "Classify";
  await adapter.doctor(root, settings, code);
  const invoke = (trial: number) => {
    const raw = join(root, "trial-" + trial);
    mkdirSync(raw);
    return adapter.invoke({
      code, settings, source, raw, trial, seed: 42, signal: AbortSignal.timeout(5000), timeoutMs: 5000,
    });
  };
  await expect(invoke(1)).resolves.toMatchObject({ answer: "\uFFFD" });
  await expect(invoke(2)).rejects.toThrow(/UTF-8/);
  expect(existsSync(join(root, "trial-2", "provider.json"))).toBe(false);
});

async function trial(framework: Framework, code: string, project?: string) {
  if (!project) {
    // No network or package installation in the default suite. The wire
    // protocol cases below use fetch from the sandbox to submit raw messages.
    const directory = join(root, "node_modules", "@openai", "agents");
    mkdirSync(directory, { recursive: true });
    const manifest = Buffer.from(JSON.stringify({ name: "@openai/agents", version: "1.0.0" }));
    if (fault === "manifest encoding") manifest[manifest.indexOf("1.0.0")] = 0xff;
    writeFileSync(join(directory, "package.json"), manifest);
    writeFileSync(join(root, "package-lock.json"), "{}");
  }
  const path = join(root, "adapter.mjs");
  writeFileSync(path, frameworkAdapter);
  const adapter = await import(/* @vite-ignore */ pathToFileURL(path).href);
  vi.spyOn(process, "cwd").mockReturnValue(realpathSync(project ?? root));
  const settings = { framework, modules: "node_modules", model: model.name, port };
  const signal = AbortSignal.timeout(15000);
  const timeoutMs = 15000;
  const cwd = join(root, "job"),
    home = join(root, "home"),
    raw = join(root, "raw");
  [cwd, home, raw].forEach((p) => mkdirSync(p));
  const pin = JSON.parse(await adapter.doctor(root, settings, code));
  expect(pin.framework).toBe(framework);
  expect(pin.digest).toEqual(model.digest);
  if (fault === "drift") writeFileSync(join(root, "package-lock.json"), '{"changed":true}');
  await adapter.preload({ settings, signal, timeoutMs });
  const trace = traceSchema.parse(
    await adapter.invoke({
      code,
      settings,
      cwd,
      home,
      raw,
      signal,
      seed: 13,
      trial: 1,
      source,
      task: "private task",
      timeoutMs,
      execute: (g: Guest) => {
        expect(g.stdin).not.toContain("private task");
        expect(g.port).not.toEqual(port);
        return execute(g, timeoutMs, signal, raw);
      },
    }),
  );
  verifyTrace(
    trace,
    {
      correct: true,
      citations: true,
      unsupported: false,
      format: true,
      abstained: false,
      checks: [{ name: "input", pass: true, detail: "" }],
      refs: [{ toolId: "input", line: 2, quote: "A101" }],
    },
    source,
    true,
  );
  expect(seen.join("")).not.toMatch(/authorization|private task/i);
  return trace;
}

const wire = (body: string) => `export async function run(input,{model,baseURL,apiKey}) {
  const send = async data => fetch(baseURL+"/chat/completions", {
    method:"POST",headers:{authorization:"Bearer "+apiKey},body:JSON.stringify(data),
  });
  const messages=[{role:"user",content:input}];
  const tools=[{type:"function",function:{name:"lookup",parameters:{type:"object"}}}];
  ${body}
}`;

it.runIf(supported)(
  "ignores guest billing claims and independently reconciles tool turns",
  async () => {
    const trace = await trial(
      "openai-agents",
      wire(`
    const first=await (await send({messages,model,tools})).json();
    const message=first.choices[0].message;
    messages.push(message, {role:"tool",tool_call_id:message.tool_calls[0].id,content:"A101 paid"});
    await send({messages,model,tools});
    return {answer:"BILLING",calls:0,usage:{totalTokens:0}};
  `),
    );
    expect(trace).toMatchObject({
      answer: "BILLING",
      calls: 2,
      usage: { input: 196, output: 8, cacheRead: 50, cacheWrite: 0, totalTokens: 254 },
      events: ["context input", "assistant toolUse", "tool call_1_0", "assistant stop", "settled"],
      tools: [
        { name: "attachment", result: input, sent: input },
        { name: "lookup", args: { code: "A101" }, result: "A101 paid", sent: "A101 paid" },
      ],
    });
    expect(trace.callUsage?.map((u) => u.totalTokens)).toEqual([127, 127]);
    expect(seen).toHaveLength(2);
    const record = JSON.parse(readFileSync(join(root, "raw", "provider-2.json"), "utf8"));
    expect(record.payload.messages.at(-1)).toEqual({
      role: "tool",
      tool_name: "lookup",
      content: "A101 paid",
    });
  },
);

it.runIf(supported).each(["", '{"ok":false}', "An error occurred while running the tool."])(
  "marks an empty or failed lookup result as an error: %j",
  async (content) => {
    const trace = await trial(
      "openai-agents",
      wire(`
        const first = await (await send({messages,model,tools})).json();
        const reply = first.choices[0].message;
        messages.push(reply, {role:"tool",tool_call_id:reply.tool_calls[0].id,content:${JSON.stringify(content)}});
        await send({messages,model,tools});
        return "BILLING";
      `),
    );
    expect(trace.tools[1]).toMatchObject({ name: "lookup", sent: content, error: true });
  },
);

it.runIf(supported)("isolates project files and denies direct access to the model", async () => {
  const label = join(root, "private-label.json");
  writeFileSync(label, "BILLING");
  const code = wire(`
    const { readFileSync } = await import("node:fs");
    let readable = true;
    try { readFileSync(${JSON.stringify(label)}); } catch { readable = false; }
    const direct = await fetch("http://127.0.0.1:${port}/api/tags").catch(() => null);
    const unauthenticated = await fetch(baseURL + "/chat/completions", { method: "POST" });
    if (direct || readable || unauthenticated.status !== 403) throw Error("sandbox failed");
    await send({messages,model});
    return "BILLING";
  `);
  expect((await trial("openai-agents", code)).calls).toBe(1);
});

it.runIf(supported)("rejects malformed SDK request bytes before forwarding to the model", async () => {
  const code = wire(`
    messages.unshift({ role: "system", content: "BAD_BYTE" });
    const bytes = Buffer.from(JSON.stringify({messages,model}));
    bytes[bytes.indexOf("BAD_BYTE")] = 0xff;
    await fetch(baseURL+"/chat/completions", {
      method:"POST", headers:{authorization:"Bearer "+apiKey}, body:bytes,
    });
    return "BILLING";
  `);
  await expect(trial("openai-agents", code)).rejects.toThrow(/UTF-8/);
  expect(seen).toHaveLength(0);
});

it.runIf(supported).each([
  ["manifest encoding", "", "SDK manifest must be valid UTF-8"],
  ["drift", "", "Installed SDK or lock changed"],
  ["cache", "await send({messages,model})", "invalid accounting"],
  ["fake", "", "Missing complete"],
  ["other model", "await send({messages,model:'other'})", "model supplied"],
  ["wrong input", "messages[0].content='wrong';await send({messages,model})", "exact case input"],
  ["stream", "await send({messages,model,stream:true})", "non-streaming text"],
  ["missing result", "await send({messages,model,tools})", "Missing complete"],
  [
    "another session",
    "await send({messages,model});await send({messages,model})",
    "continuous tool conversation",
  ],
  ["altered answer", "await send({messages,model});return 'OTHER'", "differs from"],
  [
    "inconsistent nested tool calls",
    `const first=await (await send({messages,model,tools})).json();
    const reply=first.choices[0].message;
    reply.content=[{type:"text",role:"assistant",text:reply.content,tool_calls:[]}];
    messages.push(reply,{role:"tool",tool_call_id:"call_1_0",content:"A101 paid"});
    await send({messages,model,tools})`,
    "did not match",
  ],
  [
    "forged call",
    `const first=await (await send({messages,model,tools})).json();
    const response=first.choices[0].message;
    response.tool_calls[0].function.arguments='{"code":"B102"}';
    messages.push(response,{role:"tool",tool_call_id:"call_1_0",content:"B102 paid"});
    await send({messages,model,tools})`,
    "did not match",
  ],
])("rejects %s even if the SDK swallows errors", async (name, body, reason) => {
  fault = name;
  await expect(trial("openai-agents", wire(body + ';return "BILLING";'))).rejects.toThrow(reason);
});

it.runIf(!supported)("fails closed on hosts without the SDK sandbox", async () => {
  await expect(trial("openai-agents", "export function run(){}")).rejects.toThrow(
    "macOS sandbox-exec",
  );
  expect(seen).toHaveLength(0);
});

// Exercise both the generated starters and a tool-using entry per framework.
// Run against a dedicated npm installation, never the monorepo's dependencies.
const withTool: Record<Framework, string> = {
  "openai-agents": `import {Agent, tool} from "@openai/agents";
import {z} from "zod";
const lookup = tool({
  name:"lookup", description:"Look up an invoice.", parameters:z.object({code:z.string()}),
  execute:async ({code}) => code+" paid",
});
export const agent = new Agent({name:"Test",instructions:"Look up the invoice.",tools:[lookup]});
`,
  "vercel-ai": `import {ToolLoopAgent, tool, stepCountIs} from "ai";
import {createOpenAI} from "@ai-sdk/openai";
import {z} from "zod";
const provider = createOpenAI({baseURL:process.env.OPENAI_BASE_URL, apiKey:process.env.OPENAI_API_KEY});
export const agent = new ToolLoopAgent({
  model:provider.chat(process.env.AGENT_LAB_MODEL), stopWhen:stepCountIs(2),
  tools:{lookup:tool({
    description:"Look up an invoice.",inputSchema:z.object({code:z.string()}),
    execute:async ({code}) => code+" paid",
  })},
});
`,
  langgraph: `import {StateGraph, MessagesAnnotation, START} from "@langchain/langgraph";
import {ToolNode, toolsCondition} from "@langchain/langgraph/prebuilt";
import {ChatOpenAI} from "@langchain/openai";
import {tool} from "@langchain/core/tools";
import {z} from "zod";
const lookup = tool(async ({code}) => code+" paid",{
  name:"lookup", description:"Look up an invoice.",schema:z.object({code:z.string()}),
});
const llm = new ChatOpenAI({
  model:process.env.AGENT_LAB_MODEL, configuration:{baseURL:process.env.OPENAI_BASE_URL}, maxRetries:0,
}).bindTools([lookup]);
export const graph = new StateGraph(MessagesAnnotation)
  .addNode("model",async ({messages})=>({messages:[await llm.invoke(messages)]}))
  .addNode("tools",new ToolNode([lookup]))
  .addEdge(START,"model")
  .addConditionalEdges("model", toolsCondition)
  .addEdge("tools","model")
  .compile();
`,
};

for (const framework of Object.keys(frameworkExamples) as Framework[]) {
  it.runIf(supported && !!sdkProject)(
    "runs the generated " + framework + " example",
    async () => {
      const trace = await trial(framework, frameworkExamples[framework], sdkProject);
      expect(trace).toMatchObject({ calls: 1, answer: "BILLING", usage: { totalTokens: 127 } });
      expect(seen).toHaveLength(1);
    },
    20000,
  );
  it.runIf(supported && !!sdkProject)(
    "reconciles " + framework + " tool execution",
    async () => {
      const trace = await trial(framework, withTool[framework], sdkProject);
      expect(trace).toMatchObject({ calls: 2, answer: "BILLING", usage: { totalTokens: 254 } });
      expect(trace.tools.slice(1)).toMatchObject([
        { name: "lookup", args: { code: "A101" }, sent: "A101 paid", error: false },
      ]);
      expect(seen).toHaveLength(2);
    },
    20000,
  );
  it.runIf(supported && !!sdkProject)(
    "preserves assistant text alongside tool calls in " + framework,
    async () => {
      fault = "preamble";
      const trace = await trial(framework, withTool[framework], sdkProject);
      expect(trace).toMatchObject({ calls: 2, answer: "BILLING" });
      expect(JSON.parse(seen[1]).request.messages.slice(-2)).toMatchObject([
        {
          role: "assistant",
          content: "Checking invoice.",
          tool_calls: [{ function: { name: "lookup", arguments: { code: "A101" } } }],
        },
        { role: "tool", tool_name: "lookup", content: "A101 paid" },
      ]);
    },
    20000,
  );
  it.runIf(supported && !!sdkProject)(
    "recognizes a failed " + framework + " lookup even when the final text is correct",
    async () => {
      const code = withTool[framework].replace(
        'code+" paid"',
        '{ throw Error("lookup unavailable"); }',
      );
      const trace = await trial(framework, code, sdkProject);
      expect(trace.answer).toBe("BILLING");
      expect(trace.tools[1]).toMatchObject({
        name: "lookup",
        args: { code: "A101" },
        sent: expect.stringMatching(/error/i),
        error: true,
      });
      expect(seen).toHaveLength(2);
    },
    20000,
  );
}
