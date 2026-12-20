// Trusted host. The input filter gets a separate sandbox with no network,
// no provider session and no access to the directory used to launch Aider.
import { createHash, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import {
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { dirname, join, resolve } from "node:path";

const model = "qwen3:latest";
const digest =
  "500a1f067a9f782620b40bee6f7b0c89e17ae61f686b92c24933e4ca4b2b8b41";
const context = 32768;
const options = {
  stream: false,
  temperature: 0.2,
  reasoning_effort: "none",
  max_tokens: 256,
};
const sha = (value) => createHash("sha256").update(value).digest("hex");

function paths(root, { venv, port }) {
  if (!Number.isInteger(port) || port < 1024 || port > 65535)
    throw Error("Expected a dedicated local Ollama port.");
  const env = realpathSync(resolve(root, venv));
  const python = join(env, "bin", "python");
  const runtime = dirname(dirname(realpathSync(python)));
  if (["/", "/usr", "/opt", "/opt/homebrew", "/usr/local"].includes(runtime))
    throw Error("Use a dedicated standalone Python 3.12 installation.");
  return { env, python, runtime, origin: "http://127.0.0.1:" + port };
}

async function get(origin, path) {
  const response = await fetch(origin + path, {
    redirect: "error",
    signal: AbortSignal.timeout(5000),
  }).catch(() => {
    throw Error("Start local Ollama at " + origin + " with 32768 context.");
  });
  if (!response.ok) throw Error("Local Ollama failed " + path);
  return response.json();
}

export async function doctor(root, settings, base) {
  if (process.platform !== "darwin")
    throw Error("This adapter uses macOS sandbox-exec.");
  const { env, python, origin } = paths(root, settings);
  if (
    sha(base) !==
    "5985e3ba82473258fa05e2bc4457f60b886cf6ae9c891b87dfe4fda5eb9ec0d8"
  )
    throw Error("Restore the unchanged baseline.py.");
  const pkg = join(env, "lib/python3.12/site-packages/aider");
  const cli = ["main.py", "coders/base_coder.py", "coders/ask_prompts.py"].map(
    (f) => sha(readFileSync(join(pkg, f))),
  );
  if (
    cli.some(
      (hash, index) =>
        hash !==
        [
          "a93787156610c3f03cdcc0c9c096a7140dfa208986bd739b64a745533bee9c71",
          "a621097e9d258629f2d28f2f083fb772ba956017b9f7ea7535a40544b751d081",
          "5ba1f00d47f37ce2edf6af2c97aaf0edf37b6f9343f74164c4266bb6b5a5e6f6",
        ][index],
    )
  )
    throw Error("Install a clean aider-chat 0.86.2 with uv.");
  for (const encoding of [
    "9b5ad71b2ce5302211f9c61530b329a4922fc6a4",
    "fb374d419588a4632f3f557e76b4b70aebbca790",
  ]) {
    try {
      realpathSync(join(env, "tiktoken", encoding));
    } catch {
      throw Error(
        "Populate the venv/tiktoken cache using the Aider example setup.",
      );
    }
  }
  const info = JSON.parse(
    execFileSync(
      python,
      [
        "-IBc",
        `
from importlib.metadata import distributions,version
import json,platform
print(json.dumps([platform.python_version(),version('aider-chat'),sorted((d.name,d.version) for d in distributions())]))
`,
      ],
      { env: {}, encoding: "utf8", timeout: 10000 },
    ),
  );
  if (!info[0].startsWith("3.12.") || info[1] !== "0.86.2")
    throw Error("Use Python 3.12 and aider-chat 0.86.2.");
  if (
    !(await get(origin, "/api/tags")).models.some(
      (m) => m.name === model && m.digest === digest,
    )
  )
    throw Error("Install the pinned Qwen3 8B digest.");
  return JSON.stringify({
    aider: info[1],
    python: info[0],
    packages: sha(JSON.stringify(info[2])),
    cli,
    ollama: (await get(origin, "/api/version")).version,
    model,
    digest,
    context,
    ...options,
    seed: "sha256(original reference and trial)",
    mode: "ask, read-only",
  });
}

export function capture(messages, task, file) {
  if (
    !Array.isArray(messages) ||
    messages.some(
      (m) =>
        typeof m.content !== "string" ||
        !["system", "user", "assistant"].includes(m.role) ||
        m.tool_calls,
    )
  )
    throw Error("Expected text-only Aider messages.");
  const fence = "\nuv.lock\n" + "`".repeat(3) + "\n";
  const users = messages.filter((m) => m.role === "user");
  const attached = users.filter((m) => m.content.includes(fence));
  // Aider adds its language reminder to the final user message.
  if (
    users.at(-1)?.content !== task + "\n\nReply in English.\n" ||
    attached.length !== 1
  )
    throw Error(
      "Aider did not send exactly one reference and the original question.",
    );
  const { content } = attached[0];
  const start = content.indexOf(fence) + fence.length;
  const end = "`".repeat(3) + "\n";
  const sent = content.slice(start, -end.length);
  if (!file.trim() || !content.endsWith(end) || sent !== file)
    throw Error("Attachment does not match the file shown to Aider.");
  return sent;
}

export function tokenUsage(u) {
  const cached = u?.prompt_tokens_details?.cached_tokens ?? 0;
  if (
    ![u?.prompt_tokens, u?.completion_tokens, u?.total_tokens, cached].every(
      (x) => Number.isSafeInteger(x) && x >= 0,
    ) ||
    cached > u.prompt_tokens ||
    !u.prompt_tokens ||
    u.prompt_tokens + u.completion_tokens !== u.total_tokens ||
    u.prompt_tokens + options.max_tokens > context
  )
    throw Error("Missing or inconsistent Ollama usage.");
  return {
    input: u.prompt_tokens - cached,
    cacheRead: cached,
    cacheWrite: 0,
    output: u.completion_tokens,
    totalTokens: u.total_tokens,
  };
}

async function record(origin, task, file, seed, raw, launch) {
  const path = "/" + randomUUID() + "/v1";
  const controller = new AbortController();
  let seen = false,
    failure,
    trace;
  const server = createServer(async (req, res) => {
    try {
      if (
        seen ||
        req.method !== "POST" ||
        req.url !== path + "/chat/completions"
      )
        throw Error("Expected one Aider completion.");
      seen = true;
      req.setEncoding("utf8");
      let body = "";
      for await (const chunk of req) {
        body += chunk;
        if (body.length > 1_000_000) throw Error("Exceeded recording limit.");
      }
      const input = JSON.parse(body);
      if (input.model !== model || input.stream || input.tools)
        throw Error("Unexpected model, tool or stream.");
      const sent = capture(input.messages, task, file);
      const messages = input.messages.map(({ role, content }) => ({
        role,
        content,
      }));
      const payload = { model, messages, ...options, seed };
      const upstream = await fetch(origin + "/v1/chat/completions", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
        redirect: "error",
        signal: controller.signal,
      });
      if (!upstream.ok) throw Error("Ollama HTTP " + upstream.status);
      const reply = await upstream.json();
      const active = (await get(origin, "/api/ps")).models.find(
        (m) => m.digest === digest,
      );
      const item = reply.choices?.[0];
      if (
        active?.context_length !== context ||
        reply.model !== model ||
        reply.choices.length !== 1 ||
        item?.message?.role !== "assistant" ||
        typeof item.message.content !== "string" ||
        !["stop", "length"].includes(item.finish_reason) ||
        item.message.tool_calls ||
        item.message.reasoning
      )
        throw Error("Unexpected provider result or runtime context.");
      writeFileSync(
        join(raw, "provider.json"),
        JSON.stringify({ payload, reply, context, digest }) + "\n",
        { mode: 0o600, flag: "wx" },
      );
      trace = {
        answer: item.message.content,
        calls: 1,
        usage: tokenUsage(reply.usage),
        tools: [
          {
            id: "lock",
            name: "attachment",
            args: { file: "uv.lock" },
            result: file,
            sent,
            error: false,
          },
        ],
        events: ["context lock", "assistant " + item.finish_reason, "settled"],
      };
      res
        .writeHead(200, { "content-type": "application/json" })
        .end(JSON.stringify(reply));
    } catch (error) {
      failure ??= error;
      res
        .writeHead(400, { "content-type": "application/json" })
        .end('{"error":{"message":"Recording rejected"}}');
    }
  });
  server.listen(0, "127.0.0.1");
  try {
    await once(server, "listening");
    const { port } = server.address();
    const output = await launch(port, "http://127.0.0.1:" + port + path);
    if (failure) throw failure;
    if (
      !trace ||
      (trace.answer.trim() && !output.includes(trace.answer.trim()))
    )
      throw Error("No matching Aider output for recorded reply.");
    return trace;
  } finally {
    controller.abort();
    server.close();
    server.closeAllConnections();
  }
}

// Bind the public question to each input. Never derive requests from the
// filtered text, a model response or private labels.
export function question(template, source) {
  const names =
    /^L0001 # Inventory: ([a-z0-9.-]+, [a-z0-9.-]+, [a-z0-9.-]+)\n/.exec(
      source,
    )?.[1];
  if (!names || !template.includes("{packages}"))
    throw Error("Missing inventory or question placeholder.");
  return template.replace("{packages}", names);
}

// Use the same runner sandbox for both subprocesses. Keep the filter's
// filesystem separate and never ask it to launch or instrument Aider.
export async function invoke({
  root,
  settings,
  source,
  task: template,
  code,
  variant,
  trial,
  home,
  cwd,
  raw,
  execute,
}) {
  const task = question(template, source);
  const { env, python, runtime, origin } = paths(root, settings);
  const launcher = `import {spawnSync} from "node:child_process";
const [python, ...args]=process.argv.slice(2);
const child=spawnSync(python,["-IB",...args],{stdio:"inherit",env:process.env});
if(child.error) throw child.error;
process.exitCode=child.status??1;\n`;
  const filterDir = join(cwd, "filter");
  const filterHome = join(home, "filter");
  for (const dir of [filterDir, filterHome]) mkdirSync(dir, { mode: 0o700 });
  writeFileSync(join(filterDir, "prepare.py"), code);
  const entry = join(filterDir, "run.mjs");
  writeFileSync(entry, launcher);
  const file = await execute({
    cwd: filterDir,
    home: filterHome,
    entry,
    args: [python, "-S", "prepare.py"],
    stdin: source,
    read: [env, runtime],
    helpers: [python],
  });
  for (const filename of ["events.jsonl", "stderr"])
    renameSync(join(raw, filename), join(raw, "filter-" + filename));
  if (
    !file.trim() ||
    Buffer.byteLength(file) > 100000 ||
    (variant === "base" && file !== source)
  )
    throw Error("Invalid reference or modified stock input.");
  const seed =
    parseInt(sha(JSON.stringify([source, trial])).slice(0, 8), 16) & 0x7fffffff;
  const job = join(cwd, "aider");
  const fresh = join(home, "aider");
  mkdirSync(job);
  mkdirSync(fresh);
  writeFileSync(join(job, "uv.lock"), file);
  const name = "openai/" + model;
  writeFileSync(
    join(job, ".aider.model.metadata.json"),
    JSON.stringify({
      [name]: {
        max_input_tokens: context,
        max_output_tokens: options.max_tokens,
        litellm_provider: "openai",
        mode: "chat",
      },
    }),
  );
  return record(origin, task, file, seed, raw, (port, url) => {
    const cli = join(job, "aider.mjs");
    const local = {
      OPENAI_API_KEY: "local",
      OPENAI_API_BASE: url,
      LITELLM_LOCAL_MODEL_COST_MAP: "True",
      GIT_PYTHON_REFRESH: "quiet",
      TIKTOKEN_CACHE_DIR: join(env, "tiktoken"),
      COLUMNS: "4096",
      NO_COLOR: "1",
      OPENBLAS_NUM_THREADS: "1",
    };
    writeFileSync(
      cli,
      "Object.assign(process.env," + JSON.stringify(local) + ");\n" + launcher,
    );
    return execute({
      cwd: job,
      home: fresh,
      entry: cli,
      read: [env, runtime],
      helpers: [python],
      port,
      args: [
        python,
        "-m",
        "aider",
        "--no-git",
        "--no-check-update",
        "--no-show-release-notes",
        "--no-analytics",
        "--no-stream",
        "--no-pretty",
        "--no-suggest-shell-commands",
        "--no-show-model-warnings",
        "--no-auto-commits",
        "--chat-history-file",
        join(fresh, "chat"),
        "--input-history-file",
        join(fresh, "input"),
        "--chat-mode",
        "ask",
        "--chat-language",
        "English",
        "--model",
        name,
        "--read",
        "uv.lock",
        "--message",
        task,
      ],
    });
  });
}
