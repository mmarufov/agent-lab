// Trusted side. The extension runs only in the restricted child.
import { createServer } from "node:http";
import { isDeepStrictEqual } from "node:util";
import { once } from "node:events";
import { createHash, randomUUID } from "node:crypto";
import {
  copyFileSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  realpathSync,
} from "node:fs";
import { resolve, join } from "node:path";
import { execFileSync } from "node:child_process";

const model = "qwen3:latest";
const digest =
  "500a1f067a9f782620b40bee6f7b0c89e17ae61f686b92c24933e4ca4b2b8b41";
const context = 32768;
const names = ["read", "grep", "find", "ls"];
const sha = (path) =>
  createHash("sha256").update(readFileSync(path)).digest("hex");
function paths(root, settings) {
  const modules = realpathSync(resolve(root, settings.modules));
  const entry = realpathSync(join(modules, ".bin/pi"));
  const helpers = ["rg", "fd"].map((n) =>
    realpathSync(resolve(root, settings.bin, n)),
  );
  const origin = "http://127.0.0.1:" + Number(settings.port);
  return { modules, entry, helpers, origin };
}
async function get(origin, path) {
  const res = await fetch(origin + path, {
    signal: AbortSignal.timeout(4000),
    redirect: "error",
  }).catch(() => {
    throw Error(
      "Start dedicated local Ollama at " + origin + " with 32768 context",
    );
  });
  if (!res.ok) throw Error("Ollama " + path + " failed");
  return res.json();
}
export async function doctor(root, settings, base) {
  if (base !== "")
    throw Error(
      "Pi baseline must be empty. No extension is loaded in this arm.",
    );
  if (
    !Number.isInteger(settings?.port) ||
    settings.port < 1024 ||
    settings.port > 65535
  )
    throw Error("Choose a dedicated loopback Ollama port.");
  if (process.platform !== "darwin")
    throw Error("Pi recording currently requires macOS");
  const { modules, entry, helpers, origin } = paths(root, settings);
  if (
    !entry.startsWith(modules + "/@earendil-works/pi-coding-agent/") ||
    sha(entry) !==
      "e79626f2dd6f94aa45d30f3fa63cd84319a6eefcd150b353cfaf274366926774"
  )
    throw Error("Expected the pinned unmodified Pi 1.10.0 CLI.");
  const pkg = JSON.parse(
    readFileSync(join(modules, "@earendil-works/pi-coding-agent/package.json")),
  );
  if (
    pkg.version !== "1.10.0" ||
    pkg.name !== "@earendil-works/pi-coding-agent"
  )
    throw Error("Install @earendil-works/pi-coding-agent@1.10.0");
  if (
    !(await get(origin, "/api/tags")).models.some(
      (m) => m.name === model && m.digest === digest,
    )
  )
    throw Error("Expected pinned local Qwen3 8B digest");
  const version = (await get(origin, "/api/version")).version;
  return JSON.stringify({
    pi: pkg.version,
    cli: sha(entry),
    ollama: version,
    model,
    digest,
    context,
    maxTokens: 2048,
    tools: names,
    thinking: "off",
    temperature: 0.6,
    ...(settings.citationAudit && {
      sampling: "cold per attempt, seed by source/trial/turn, cwd=.",
      edits: "unique line IDs from complete read only",
    }),
    maxCalls: 12,
    helpers: helpers.map((p) => [
      execFileSync(p, ["--version"]).toString().split("\n")[0],
      sha(p),
    ]),
  });
}

export function completion(stream) {
  const fields = stream
    .split(/\r?\n/)
    .filter((s) => s.startsWith("data:"))
    .map((s) => s.slice(5).trim());
  if (fields.pop() !== "[DONE]") throw Error("Missing provider termination");
  const frames = fields.map((s) => JSON.parse(s));
  let answer = "",
    usage = null,
    finish = null;
  const calls = new Map();
  for (const frame of frames) {
    if (
      frame.error ||
      !Array.isArray(frame.choices) ||
      frame.choices.length > 1
    )
      throw Error("Unexpected provider response");
    if (frame.usage) usage = frame.usage;
    const choice = frame.choices[0];
    if (!choice) continue;
    if (finish) throw Error("Completion after terminal event");
    finish = choice.finish_reason;
    answer += choice.delta?.content ?? "";
    for (const call of choice.delta?.tool_calls ?? []) {
      const index = call.index ?? 0;
      const combined = calls.get(index) ?? { id: "", name: "", args: "" };
      combined.id += call.id ?? "";
      combined.name += call.function?.name ?? "";
      combined.args += call.function?.arguments ?? "";
      calls.set(index, combined);
    }
  }
  if (!["stop", "tool_calls", "length"].includes(finish))
    throw Error("Provider did not finish");
  const tools = [...calls.values()].map((c) => ({
    ...c,
    args: JSON.parse(c.args),
  }));
  if (tools.some((t) => !t.id || !names.includes(t.name)))
    throw Error("Malformed provider tool call");
  return { usage, answer, finish, tools };
}

// Only this recorder may contact inference. Never forward guest headers or paths.
async function recorder(origin, task, pairing) {
  const key = randomUUID(),
    records = [],
    abort = new AbortController();
  let busy = false,
    failure;
  const server = createServer(async (req, res) => {
    if (
      busy ||
      records.length >= 12 ||
      req.method !== "POST" ||
      req.url !== "/" + key + "/v1/chat/completions"
    ) {
      res.writeHead(403).end();
      failure = "Rejected recording request";
      return;
    }
    busy = true;
    try {
      let body = "";
      req.setEncoding("utf8");
      for await (const chunk of req) {
        body += chunk;
        if (body.length > 2_000_000) throw Error("Request too large");
      }
      const input = JSON.parse(body);
      if (
        input.model !== model ||
        !input.stream ||
        !Array.isArray(input.messages)
      )
        throw Error("Unexpected model or stream");
      const offered = input.tools?.map((t) => t.function.name).sort();
      if (JSON.stringify(offered) !== JSON.stringify([...names].sort()))
        throw Error("Unexpected tool set: " + offered);
      // Only permit plain text. Never pass image URLs, alternate endpoints or arbitrary options.
      if (
        input.messages.some(
          (m) =>
            m.content != null &&
            typeof m.content !== "string" &&
            (!Array.isArray(m.content) ||
              m.content.some(
                (c) => c.type !== "text" || typeof c.text !== "string",
              )),
        )
      )
        throw Error("Non-text model input");
      const content = (m) =>
        typeof m.content === "string"
          ? m.content
          : m.content.map((c) => c.text).join("\n");
      const users = input.messages.filter((m) => m.role === "user");
      if (users.length !== 1 || content(users[0]) !== task)
        throw Error("Guest changed the task");
      const payload = {
        model,
        messages: input.messages,
        tools: input.tools,
        stream: true,
        stream_options: { include_usage: true },
        temperature: 0.6,
        max_tokens: 2048,
      };
      const audit = {};
      if (pairing) {
        // Both variants use the same prompt and random stream within a pair.
        // Only the disposable absolute work directory differs between Pi processes.
        const system = payload.messages[0];
        const cwd = "<cwd>\n" + pairing.cwd + "\n</cwd>";
        if (
          system.role !== "system" ||
          typeof system.content !== "string" ||
          !system.content.endsWith(cwd)
        )
          throw Error("Unexpected Pi workspace prompt");
        system.content =
          system.content.slice(0, -cwd.length) + "<cwd>\n.\n</cwd>";
        payload.seed =
          createHash("sha256")
            .update(
              JSON.stringify([pairing.source, pairing.trial, records.length]),
            )
            .digest()
            .readUInt32BE(0) & 0x7fffffff;
        audit.seed = payload.seed;
        // Normalize random tool-call IDs and unordered argument keys only
        // for the digest. Preserve the request and recorded tool evidence.
        const ids = new Map();
        const canonical = payload.messages.map((m) => {
          if (m.tool_calls)
            return {
              ...m,
              tool_calls: m.tool_calls.map((t) => {
                ids.set(t.id, ids.size);
                const args = JSON.parse(t.function.arguments);
                return {
                  ...t,
                  id: ids.get(t.id),
                  function: {
                    ...t.function,
                    arguments: JSON.stringify(args, Object.keys(args).sort()),
                  },
                };
              }),
            };
          return m.role === "tool"
            ? { ...m, tool_call_id: ids.get(m.tool_call_id) }
            : m;
        });
        audit.inputHash = createHash("sha256")
          .update(
            JSON.stringify({
              ...payload,
              messages: canonical,
            }),
          )
          .digest("hex");
      }
      const upstream = await fetch(origin + "/v1/chat/completions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        redirect: "error",
        signal: abort.signal,
      });
      if (!upstream.ok) throw Error("Local inference HTTP " + upstream.status);
      const active = (await get(origin, "/api/ps")).models.find(
        (m) => m.digest === digest,
      );
      if (active?.context_length !== context)
        throw Error(
          "Active model digest/context mismatch: " + active?.context_length,
        );
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      const chunks = [];
      let size = 0;
      for await (const chunk of upstream.body) {
        size += chunk.length;
        if (size > 8388608) throw Error("Oversized completion");
        chunks.push(chunk);
        res.write(chunk);
      }
      const record = completion(Buffer.concat(chunks).toString());
      const sent = input.messages
        .filter((m) => m.role === "tool")
        .map((m) => ({ id: m.tool_call_id, text: content(m) }));
      records.push({
        ...record,
        sent,
        context: active.context_length,
        ...audit,
      });
      res.end();
    } catch (e) {
      failure = e.message;
      res.destroy();
    } finally {
      busy = false;
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const port = server.address().port;
  return {
    port,
    url: "http://127.0.0.1:" + port + "/" + key + "/v1",
    records,
    check() {
      if (failure) throw Error(failure);
    },
    close() {
      abort.abort();
      server.closeAllConnections();
      server.close();
    },
  };
}

export async function invoke({
  root,
  settings,
  source,
  task,
  code,
  variant,
  trial = 1,
  home,
  cwd,
  raw,
  execute,
}) {
  const { modules, entry, helpers, origin } = paths(root, settings);
  const config = join(home, "config");
  mkdirSync(join(config, "bin"), { recursive: true });
  for (const [i, name] of ["rg", "fd"].entries())
    copyFileSync(helpers[i], join(config, "bin", name));
  writeFileSync(join(cwd, "ci.log"), source);
  const audit = settings.citationAudit === true;
  if (
    audit &&
    (await get(origin, "/api/ps")).models.some((m) => m.digest === digest)
  ) {
    // Dedicated local server only. Never let the second arm inherit the first
    // arm's prompt cache. Include the cold start in both elapsed times.
    const response = await fetch(origin + "/api/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model, keep_alive: 0, stream: false }),
      signal: AbortSignal.timeout(15000),
      redirect: "error",
    });
    if (!response.ok || (await response.json()).done_reason !== "unload")
      throw Error("Cannot reset dedicated Ollama worker");
  }
  const proxy = await recorder(
    origin,
    task,
    audit ? { source, trial, cwd: realpathSync(cwd) } : undefined,
  );
  try {
    writeFileSync(
      join(config, "models.json"),
      JSON.stringify({
        providers: {
          ollama: {
            baseUrl: proxy.url,
            api: "openai-completions",
            apiKey: "ollama",
            models: [{ id: model, contextWindow: context, maxTokens: 2048 }],
          },
        },
      }),
    );
    const args = [
      "--agent-dir",
      config,
      "--mode",
      "json",
      "--no-session",
      "--offline",
      "--no-mcp",
      "--no-extensions",
      "--no-context-files",
      "--no-skills",
      "--no-prompt-templates",
      "--tools",
      names.join(","),
      "--provider",
      "ollama",
      "--model",
      model,
      "--thinking",
      "off",
    ];
    const read = [modules];
    if (variant === "candidate") {
      const file = join(cwd, "..", "index.ts");
      writeFileSync(file, code);
      read.push(file);
      args.push("-e", file);
    }
    const stdout = await execute({
      entry,
      args: [...args, task],
      cwd,
      home,
      port: proxy.port,
      read,
      helpers: ["rg", "fd"].map((n) => join(config, "bin", n)),
    });
    proxy.check();
    return normalize(
      stdout,
      proxy.records,
      audit ? { source, variant } : undefined,
    );
  } catch (error) {
    if (!["timeout", "interrupted"].includes(error.message)) proxy.check();
    throw error;
  } finally {
    proxy.close();
    writeFileSync(
      join(raw, "provider.json"),
      JSON.stringify(
        proxy.records.map(
          (
            { usage, sent, context, tools, finish, answer, inputHash, seed },
            index,
          ) => ({
            usage,
            sent,
            context,
            tools,
            finish,
            ...(audit && {
              inputHash,
              seed,
              ...(index === proxy.records.length - 1 && { answer }),
            }),
          }),
        ),
      ),
    );
  }
}

// Independently restrict extension edits on the trusted side of the sandbox.
// Never execute the candidate or consult a reference answer here.
function checkCitations(before, after, tools, source) {
  const json = /^```(?:json)?\s*\n([\s\S]+)\n```$/i.exec(before)?.[1] ?? before;
  const value = JSON.parse(json);
  const shape = (obj, expected) =>
    Object.keys(obj).sort().join(",") === expected;
  const entries = value.evidence;
  if (
    !shape(value, "evidence,outcome") ||
    !["failed", "healthy", "insufficient"].includes(value.outcome) ||
    !Array.isArray(entries) ||
    !entries.length ||
    json.replace(/"(?:[^"\\]|\\.)*"/gs, "").split(":").length !==
      3 + 2 * entries.length ||
    !tools.some(
      (t) =>
        !t.error &&
        t.name === "read" &&
        t.result === source &&
        t.sent === source,
    )
  )
    throw Error("Missing complete CI evidence for citation edit");
  const rows = source.replace(/\n$/, "").split("\n");
  let index = 0;
  const expected = before.replace(
    /"line"\s*:\s*"L\d{4,}"|"(?:[^"\\]|\\.)*"/gs,
    (token) => {
      if (!token.startsWith('"line"') || !token.includes(":")) return token;
      const entry = entries[index++];
      if (
        !shape(entry, "line,quote") ||
        typeof entry.quote !== "string" ||
        !entry.quote.trim() ||
        /[\r\n]/.test(entry.quote) ||
        [...entry.quote].length < 4 ||
        [...entry.quote].length > 320 ||
        !token.endsWith(JSON.stringify(entry.line))
      )
        throw Error("Invalid original citation");
      const hits = rows.filter((row) =>
        row.replace(/^L\d+ /, "").includes(entry.quote),
      );
      if (hits.length !== 1) return token;
      return token.replace(/L\d+(?="$)/, hits[0].split(" ")[0]);
    },
  );
  if (entries.length !== index || expected !== after)
    throw Error("Unauthorized change to provider answer");
}

export function normalize(stdout, records, audit = undefined) {
  const trace = stdout
    .trimEnd()
    .split("\n")
    .map((s) => JSON.parse(s));
  if (
    trace[0]?.type !== "session" ||
    trace.at(-1)?.type !== "agent_settled" ||
    trace.at(-1).aborted ||
    trace.at(-2)?.type !== "agent_end" ||
    trace.at(-2).willRetry ||
    trace.filter((e) => e.type === "agent_settled").length !== 1
  )
    throw Error("Pi did not settle cleanly");
  const events = [],
    tools = [],
    pending = new Map();
  let calls = 0,
    answer = "",
    usage = {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 0,
    };
  for (const e of trace) {
    if (/retry|compaction|extension_error|abort/.test(e.type))
      throw Error("Unmatched Pi event: " + e.type);
    if (e.type === "message_end" && e.message.role === "assistant") {
      const m = e.message,
        record = records[calls++];
      if (
        !record ||
        !["toolUse", "stop", "length"].includes(m.stopReason) ||
        pending.size
      )
        throw Error("Incomplete model turn: " + m.stopReason);
      if (
        record.context !== context ||
        (record.finish === "length") !== (m.stopReason === "length") ||
        (m.stopReason === "length" && calls !== records.length)
      )
        throw Error("Unmatched token limit or incorrect context");
      const planned = m.content
        .filter((c) => c.type === "toolCall")
        .map((c) => ({ id: c.id, name: c.name, args: c.arguments }));
      if (
        !isDeepStrictEqual(record.tools, planned) ||
        Boolean(planned.length) !== (m.stopReason === "toolUse") ||
        (record.finish === "tool_calls" && !planned.length)
      )
        throw Error("Provider tool calls differ from Pi");
      if (
        record.sent.length !== tools.length ||
        new Set(record.sent.map((s) => s.id)).size !== tools.length ||
        record.sent.some((s) => !tools.some((t) => t.id === s.id))
      )
        throw Error("Missing or duplicate tool request evidence");
      const text = m.content
        .filter((c) => c.type === "text")
        .map((c) => c.text)
        .join("");
      for (const t of tools) {
        const sent = record.sent.find((s) => s.id === t.id);
        if (t.sent !== null && t.sent !== sent.text)
          throw Error("Tool evidence changed during the session");
        t.sent = sent.text;
      }
      if (record.answer.trim() !== text.trim()) {
        if (
          audit?.variant !== "candidate" ||
          calls !== records.length ||
          m.stopReason !== "stop"
        )
          throw Error("Assistant differs from recorded completion");
        checkCitations(record.answer.trim(), text.trim(), tools, audit.source);
      }
      if (m.stopReason !== "toolUse") {
        answer = audit ? text.trim() : text;
        if (audit && !isDeepStrictEqual(trace.at(-2).messages?.at(-1), m))
          throw Error("Final Pi message does not match agent_end");
      }
      for (const c of m.content.filter((c) => c.type === "toolCall")) {
        if (
          !names.includes(c.name) ||
          pending.has(c.id) ||
          tools.some((t) => t.id === c.id)
        )
          throw Error("Unexpected tool call");
        pending.set(c.id, c);
      }
      const u = m.usage,
        provider = record.usage;
      if (!u || !provider || !provider.total_tokens) usage = null;
      if (usage) {
        if (
          u.totalTokens !== provider.total_tokens ||
          u.output !== provider.completion_tokens ||
          u.input + u.cacheRead + u.cacheWrite !== provider.prompt_tokens
        )
          throw Error("Pi and provider usage disagree");
        for (const k of Object.keys(usage)) usage[k] += u[k];
      }
      events.push("assistant " + m.stopReason);
    }
    if (e.type === "tool_execution_start" || e.type === "tool_execution_end") {
      const call = pending.get(e.toolCallId);
      if (!call || call.name !== e.toolName) throw Error("Unmatched Pi tool");
      if (e.type === "tool_execution_start") {
        if (call.started || !isDeepStrictEqual(e.args, call.arguments))
          throw Error("Repeated or altered tool start");
        call.started = true;
        call.args = e.args;
      } else {
        if (!call.started) throw Error("Missing tool start");
        pending.delete(call.id);
        tools.push({
          id: call.id,
          name: call.name,
          args: call.args,
          result: e.result.content.map((c) => c.text).join("\n"),
          error: e.isError,
          sent: null,
        });
        events.push("tool " + call.id);
      }
    }
  }
  if (
    pending.size ||
    calls !== records.length ||
    !calls ||
    !["assistant stop", "assistant length"].includes(events.at(-1)) ||
    tools.some((t) => t.sent === null)
  )
    throw Error("Incomplete Pi evidence");
  return {
    tools,
    answer,
    ...(audit && { providerAnswer: records.at(-1).answer.trim() }),
    calls,
    usage,
    events: [...events, "settled"],
  };
}
