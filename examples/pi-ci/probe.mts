// Run in the repository, outside the scored series. Actual Pi + a scripted
// loopback provider for deterministic exercising of all four read-only tools.
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { resolve, dirname } from "node:path";
import { execute } from "../../packages/runner/src/sandbox.ts";
import { doctor, invoke } from "./adapter.mjs";

const root = dirname(resolve(process.argv[2]));
const cfg = JSON.parse(readFileSync(process.argv[2], "utf8"));
const auditing = cfg.settings.citationAudit === true;
const draft =
  '{"outcome":"failed","evidence":[{"line":"L0074","quote":"ERROR MARKER"}]}';
const raw = mkdtempSync(resolve(root, "pi-tools-"));
const tools = [
  ["ls", { path: "." }],
  ["find", { path: ".", pattern: "*.log" }],
  ["grep", { path: "ci.log", pattern: "MARKER" }],
  ["read", { path: "ci.log" }],
  ["read", { path: "ci.log", offset: 50, limit: 1 }],
] as const;
let i = 0;
const server = createServer((req, res) => {
  if (req.url === "/api/tags") return res.end('{"models":[]}');
  if (req.url === "/api/generate") return res.end('{"done_reason":"unload"}');
  if (req.url === "/api/ps")
    return res.end(
      JSON.stringify({
        models: [
          {
            digest:
              "500a1f067a9f782620b40bee6f7b0c89e17ae61f686b92c24933e4ca4b2b8b41",
            context_length: 32768,
          },
        ],
      }),
    );
  req.resume();
  const call = tools[i++];
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  const delta = call
    ? {
        tool_calls: [
          {
            index: 0,
            id: "call_" + i,
            type: "function",
            function: { name: call[0], arguments: JSON.stringify(call[1]) },
          },
        ],
      }
    : { content: auditing ? draft : "probe complete" };
  for (const choice of [
    { delta, finish_reason: null },
    { delta: {}, finish_reason: call ? "tool_calls" : "stop" },
  ]) {
    const frame = {
      id: "probe-" + i,
      object: "chat.completion.chunk",
      model: "qwen3:latest",
      choices: [{ index: 0, ...choice }],
      usage: choice.finish_reason
        ? { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 }
        : null,
    };
    res.write("data: " + JSON.stringify(frame) + "\n\n");
  }
  res.end("data: [DONE]\n\n");
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const source =
  Array.from(
    { length: 120 },
    (_, i) =>
      "L" +
      String(i + 1).padStart(4, "0") +
      " " +
      (i === 74 ? "ERROR MARKER" : "Ordinary unrelated build message repeated"),
  ).join("\n") + "\n";
try {
  const settings = {
    ...cfg.settings,
    port: (server.address() as { port: number }).port,
  };
  await assert.rejects(doctor(root, settings, ""), /Expected pinned local/);
  async function collect(variant: string, directory: string) {
    const job = directory + "/job";
    const user = directory + "/home";
    mkdirSync(job, { recursive: true });
    mkdirSync(user, { recursive: true });
    i = 0;
    return invoke({
      root,
      settings,
      task: "Scripted test of tool availability",
      source,
      variant,
      code: readFileSync(resolve(root, cfg.candidate), "utf8"),
      cwd: job,
      home: user,
      raw: directory,
      execute: (g: Parameters<typeof execute>[0]) =>
        execute(g, 30000, new AbortController().signal, directory),
    });
  }
  const trace = await collect("candidate", raw);
  if (auditing) {
    const base = await collect("base", raw + "/control");
    assert.equal(base.answer, draft);
    assert.equal(base.providerAnswer, draft);
    assert.equal(trace.providerAnswer, draft);
    assert.equal(trace.answer, draft.replace("L0074", "L0075"));
    assert.equal(base.calls, trace.calls);
    assert.deepEqual(base.usage, trace.usage);
    const requests = (dir: string) =>
      JSON.parse(readFileSync(dir + "/provider.json", "utf8")).map(
        ({ seed, inputHash }: { seed: number; inputHash: string }) => [
          seed,
          inputHash,
        ],
      );
    assert.deepEqual(requests(raw), requests(raw + "/control"));
    console.log(
      "Original and corrected replies confirmed against the same requests.",
    );
  }
  assert.equal(trace.tools.length, tools.length);
  for (const [n, expected] of [
    /ci\.log/,
    /ci\.log/,
    /MARKER/,
    auditing ? /^L0001 / : /\[omitted L/,
    /^L0050 /,
  ].entries()) {
    const event = trace.tools[n];
    assert.equal(event.name, tools[n][0]);
    assert.equal(event.error, false, event.result);
    assert.match(event.result, expected);
    assert.match(event.sent ?? "", expected);
    console.log(event.name, "confirmed in result and subsequent request");
  }
  console.log("Scripted provider only. No model usage or score.", raw);
} finally {
  server.closeAllConnections();
  server.close();
}
