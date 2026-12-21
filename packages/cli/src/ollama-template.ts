// Copied verbatim into the project so a reviewer can inspect every request.
// The runner hashes this adapter and its settings into the workload identity.
export const ollamaHttp = String.raw`import { createHash } from "node:crypto";
import { isUtf8 } from "node:buffer";
import { writeFileSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";

const context = 8192, maxTokens = 512;
let pinned;

function api(port, path, body, signal) {
  if (!Number.isSafeInteger(port) || port < 1024 || port > 65535)
    throw Error("Use a local Ollama port between 1024 and 65535.");
  return new Promise((resolve, reject) => {
    const req = request({
      host: "127.0.0.1", port, path: "/api/" + path, agent: false,
      method: body ? "POST" : "GET", headers: { "content-type": "application/json" },
      signal,
    }, res => {
      // No redirects or proxy environment. Reject errors without logging bodies.
      if (res.statusCode !== 200) {
        res.destroy();
        return reject(Error("Local Ollama " + path + " returned HTTP " + res.statusCode));
      }
      let bytes = 0;
      const parts = [];
      res.on("error", reject);
      res.on("data", chunk => {
        bytes += chunk.length;
        if (bytes > 8 * 1024 * 1024) res.destroy(Error("Ollama response exceeded 8 MiB."));
        else parts.push(chunk);
      });
      res.on("end", () => {
        const data = Buffer.concat(parts);
        if (!isUtf8(data)) return reject(Error("Local Ollama response must be valid UTF-8."));
        try { resolve(JSON.parse(data.toString("utf8"))); }
        catch { reject(Error("Invalid local Ollama response.")); }
      });
    });
    req.on("error", e => reject(e.code === "ECONNREFUSED"
      ? Error("Start local Ollama on 127.0.0.1:" + port + " with cloud disabled.") : e));
    req.end(body ? JSON.stringify(body) : undefined);
  });
}

function local(m) {
  return m && !m.remote_host && !m.remote_model && m.details?.format === "gguf";
}
`;

// Shared model selection, identity checks and preload for generated adapters.
export const ollamaRuntime = String.raw`  const { port, model } = settings;
  const signal = AbortSignal.timeout(10000);
  const { version } = await api(port, "version", null, signal);
  const { models } = await api(port, "tags", null, signal);
  const available = models.filter(m => local(m) &&
    /^[\w.-]+(?:\/[\w.-]+)?(?::[\w.-]+)?$/.test(m.name) &&
    !/cloud/i.test(m.name) && /^[a-f0-9]{64}$/.test(m.digest));
  const selected = model ? available.find(m => m.name === model || m.name === model + ":latest")
    : available.length === 1 ? available[0] : undefined;
  if (!selected || !/^\d+\.\d+\.\d+/.test(version))
    throw Error("Set settings.model to a locally installed GGUF model in lab.json. Run ollama list to see local names.");
  const details = await api(port, "show", { model: selected.name }, signal);
  const arch = details.model_info?.["general.architecture"];
  if (!local(details) || !(details.model_info?.[arch + ".context_length"] >= context))
    throw Error("Expected a local GGUF model with at least 8192 tokens of context.");
  pinned = { version, name: selected.name, digest: selected.digest, context, maxTokens };
  return JSON.stringify(pinned);
}

async function checkModel(port, signal, active = false) {
  const data = await api(port, active ? "ps" : "tags", null, signal);
  const target = data.models?.find(m => m.name === pinned.name);
  if (!local(target) || target.digest !== pinned.digest || (active && target.context_length !== context))
    throw Error("Local Ollama model identity or active context differs from preflight.");
}

// Called only before actual execution. Loading weights must not accrue
// generated tokens, receive test inputs or count toward either variant.
export async function preload({ settings, signal, timeoutMs }) {
  const cancel = AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]);
  const { port } = settings;
  await checkModel(port, cancel);
  const reply = await api(port, "chat", {
    model: pinned.name, messages: [], stream: false, options: { num_ctx: context },
  }, cancel);
  if (reply.model !== pinned.name || reply.done !== true || reply.done_reason !== "load" ||
      reply.message?.content !== "" || reply.message.thinking || reply.message.tool_calls?.length ||
      reply.remote_host || reply.remote_model ||
      [reply.eval_count, reply.prompt_eval_count, reply.prompt_eval_cached_count].some(n => (n ?? 0) !== 0))
    throw Error("Expected an empty Ollama model load with no tokens. Check the local server version before running.");
  await checkModel(port, cancel, true);
}

`;

export const ollamaAdapter = ollamaHttp + String.raw`function validatePrompt(code) {
  if (!code.trim() || Buffer.byteLength(code) > 6500)
    throw Error("Use a nonempty system prompt of at most 6500 UTF-8 bytes.");
}

export async function doctor(root, settings, base) {
  validatePrompt(base);
` + ollamaRuntime + String.raw`export async function invoke({ code, settings, source, seed, trial, timeoutMs, signal, raw }) {
  validatePrompt(code);
  const cancel = AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]);
  const { port } = settings;
  const { name: model } = pinned;
  await checkModel(port, cancel);
  const lines = source.replace(/\n$/, "").split("\n");
  const input = lines.map(row => row.replace(/^L\d+ /, "")).join("\n") + (source.endsWith("\n") ? "\n" : "");
  if (!input.trim() || Buffer.byteLength(code + input) > 7000)
    throw Error("Use a nonempty input. Prompt and input together must fit 7000 UTF-8 bytes.");
  // The task describes evaluation. Only the original prompt and case input
  // are sent to Ollama. Both variants receive the same seed per case and trial.
  const sampleSeed = createHash("sha256").update(JSON.stringify([seed, trial, source])).digest().readUInt32BE() >>> 1;
  const payload = {
    model, stream: false, think: false,
    messages: [{ role: "system", content: code }, { role: "user", content: input }],
    options: { num_ctx: context, num_predict: maxTokens, temperature: 0.2, seed: sampleSeed },
  };
  const reply = await api(port, "chat", payload, cancel);
  await checkModel(port, cancel, true);
  const prompt = reply.prompt_eval_count, output = reply.eval_count, cached = reply.prompt_eval_cached_count ?? 0;
  if (reply.model !== model || reply.done !== true || !["stop", "length"].includes(reply.done_reason) ||
      reply.message?.role !== "assistant" || typeof reply.message.content !== "string" ||
      reply.message.thinking || reply.message.tool_calls?.length || reply.remote_host || reply.remote_model ||
      ![prompt, output, cached].every(n => Number.isSafeInteger(n) && n >= 0) ||
      !prompt || !output || cached > prompt || prompt + maxTokens > context || output > maxTokens)
    throw Error("Unconfirmed local model, context, completion or token counts.");
  const answer = reply.message.content;
  const usage = { input: prompt - cached, output, cacheRead: cached, cacheWrite: 0, totalTokens: prompt + output };
  writeFileSync(join(raw, "provider.json"), JSON.stringify({
    pinned, payload, answer, finish: reply.done_reason, usage,
    counts: { prompt_eval_count: prompt, prompt_eval_cached_count: cached, eval_count: output },
  }) + "\n", { flag: "wx", mode: 0o600 });
  return {
    tools: [{ id: "input", name: "attachment",
      args: { file: "case-input.txt", sourceLines: lines.map((_, i) => i + 1) },
      result: input, sent: payload.messages[1].content, error: false }],
    answer, usage, calls: 1,
    events: ["context input", "assistant " + reply.done_reason, "settled"],
  };
}
`;
