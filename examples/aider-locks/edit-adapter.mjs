// Trusted host for single-request Aider edits. Only the file read back from
// the disposable working tree counts as the answer.
import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import {
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { dirname, join, resolve } from "node:path";
import {
  doctor as checkInstallation,
  question,
  tokenUsage,
} from "./adapter.mjs";

const shared = (file) => readFileSync(new URL(file, import.meta.url));
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const maxTokens = 1024;
const model = "qwen3:latest";
const addr = (port) => "http://127.0.0.1:" + port;
const textRows = (s) => s.replace(/\n$/, "").split("\n");

export async function doctor(root, settings, base) {
  const config = JSON.parse(await checkInstallation(root, settings, base));
  return JSON.stringify({
    ...config,
    mode: "Aider whole-file, one completion, on-disk constraints.txt",
    max_tokens: maxTokens,
    support: sha(shared("adapter.mjs")),
    filter: sha(shared("compact.py")),
  });
}

export function inputs(source) {
  const names = question("{packages}", source).split(", ");
  const before =
    "# Runtime constraints\n" + names.map((s) => s + "==0.0.0\n").join("");
  const original = source
    .slice(source.indexOf("\n") + 1)
    .replace(/^L\d{4,} /gm, "");
  if (!original.trim() || original.includes("\r"))
    throw Error("Expected a UTF-8 lockfile with LF endings.");
  return { before, original };
}

export function mapRows(original, file) {
  const rows = textRows(original);
  let next = 0;
  return textRows(file).map((line) => {
    if (line === "# [download records omitted]") return null;
    const index = rows.indexOf(line, next);
    if (index < 0) throw Error("Unrecognized row in uv.lock view.");
    next = index + 1;
    return index + 2; // 1-based, with the inventory header in the manifest only.
  });
}

export function observed(messages, task, attachments) {
  if (
    !Array.isArray(messages) ||
    messages.some(
      (m) =>
        typeof m.content !== "string" ||
        m.tool_calls ||
        !["system", "user", "assistant"].includes(m.role),
    ) ||
    messages.at(-1)?.role !== "user" ||
    !messages.at(-1).content.startsWith(task + "\n\n")
  )
    throw Error("Unexpected Aider edit request.");
  return attachments.map(({ id, args, result }) => {
    const fence = "`".repeat(3) + "\n";
    const start = "\n" + args.file + "\n" + fence;
    const matches = messages.filter(
      (m) => m.role === "user" && m.content.includes(start),
    );
    const content = matches[0]?.content;
    if (matches.length !== 1 || !content.endsWith(start + result + fence))
      throw Error("Missing or altered Aider input " + args.file);
    return {
      id,
      name: "attachment",
      args,
      result,
      error: false,
      sent: content.slice(content.indexOf(start) + start.length, -fence.length),
    };
  });
}

async function record({ settings, task, attachments, raw, seed }, launch) {
  const route = "/" + randomUUID() + "/v1";
  const origin = addr(settings.port);
  const cancel = new AbortController();
  let used = false,
    failure,
    record;
  const server = createServer(async (req, res) => {
    try {
      if (
        used ||
        req.method !== "POST" ||
        req.url !== route + "/chat/completions"
      )
        throw Error("Expected one request.");
      used = true;
      req.setEncoding("utf8");
      let body = "";
      for await (const piece of req) {
        body += piece;
        if (body.length > 1_000_000)
          throw Error("Aider request exceeds limit.");
      }
      const request = JSON.parse(body);
      if (request.model !== model || request.stream || request.tools)
        throw Error("Unexpected model or tools.");
      const tools = observed(request.messages, task, attachments);
      const messages = request.messages.map(({ role, content }) => ({
        role,
        content,
      }));
      const payload = {
        model,
        messages,
        stream: false,
        temperature: 0.2,
        reasoning_effort: "none",
        max_tokens: maxTokens,
        seed,
      };
      const safe = { redirect: "error", signal: cancel.signal };
      const response = await fetch(origin + "/v1/chat/completions", {
        ...safe,
        method: "POST",
        body: JSON.stringify(payload),
        headers: { "content-type": "application/json" },
      });
      if (!response.ok) throw Error("Local Ollama HTTP " + response.status);
      const reply = await response.json(),
        item = reply.choices?.[0];
      const active = (
        await (await fetch(origin + "/api/ps", safe)).json()
      ).models.find((m) => m.name === model);
      if (
        active?.digest !==
          "500a1f067a9f782620b40bee6f7b0c89e17ae61f686b92c24933e4ca4b2b8b41" ||
        active.context_length !== 32768 ||
        reply.model !== model ||
        reply.choices?.length !== 1 ||
        item.message?.role !== "assistant" ||
        typeof item.message.content !== "string" ||
        item.message.tool_calls ||
        item.message.reasoning ||
        !["length", "stop"].includes(item.finish_reason) ||
        reply.usage?.prompt_tokens + maxTokens > 32768
      )
        throw Error("Unexpected Ollama response or context.");
      const usage = tokenUsage(reply.usage);
      writeFileSync(
        join(raw, "provider.json"),
        JSON.stringify({
          payload,
          reply,
          digest: active.digest,
          context: active.context_length,
        }) + "\n",
        { flag: "wx", mode: 0o600 },
      );
      record = {
        tools,
        usage,
        providerAnswer: item.message.content,
        calls: 1,
        events: [
          "context lock",
          "context before",
          "assistant " + item.finish_reason,
          "settled",
        ],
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
    const stdout = await launch(port, addr(port) + route);
    if (failure) throw failure;
    if (
      !record ||
      !stdout.includes("Aider v0.86.2") ||
      stdout.includes("Traceback (most recent call last)")
    )
      throw Error("No complete Aider session.");
    return record;
  } finally {
    cancel.abort();
    server.close();
    server.closeAllConnections();
  }
}

export async function invoke({
  root,
  settings,
  source,
  code,
  variant,
  task,
  trial,
  home,
  cwd,
  raw,
  execute,
}) {
  const { before, original } = inputs(source);
  const env = realpathSync(resolve(root, settings.venv));
  const python = join(env, "bin/python"),
    runtime = dirname(dirname(realpathSync(python)));
  const dir = (base, stage) => {
    const path = join(base, stage);
    mkdirSync(path, { mode: 0o700 });
    return path;
  };
  const prepare = dir(cwd, "prepare"),
    guest = dir(cwd, "aider");
  const filterHome = dir(home, "filter"),
    fresh = dir(home, "aider"),
    project = dir(fresh, "project");
  function run(stage, house, work, args, local, port, stdin) {
    const entry = join(stage, "run.mjs");
    const options = { cwd: work, stdio: "inherit", env: local };
    writeFileSync(
      entry,
      `import {spawnSync} from "node:child_process";
const options=${JSON.stringify(options)};
options.env={...process.env,...options.env};
const p=spawnSync(${JSON.stringify(python)},process.argv.slice(2),options);
if(p.error)throw p.error;
process.exitCode=p.status??1;
`,
    );
    return execute({
      cwd: stage,
      home: house,
      entry,
      read: [env, runtime],
      helpers: [python],
      args,
      port,
      stdin,
    });
  }
  writeFileSync(join(prepare, "compact.py"), shared("compact.py"));
  writeFileSync(join(prepare, "policy.py"), code);
  const file = await run(
    prepare,
    filterHome,
    prepare,
    ["-BS", "policy.py"],
    {},
    undefined,
    original,
  );
  for (const f of ["events.jsonl", "stderr"])
    renameSync(join(raw, f), join(raw, "filter-" + f));
  if (
    !file.trim() ||
    Buffer.byteLength(file) > 100000 ||
    (variant === "base" && file !== original)
  )
    throw Error("Empty, oversized or altered stock input.");
  const sourceLines = mapRows(original, file);
  const lock = join(project, "uv.lock"),
    target = join(project, "constraints.txt");
  writeFileSync(lock, file, { mode: 0o400 });
  writeFileSync(target, before);
  const metadata = join(fresh, "models.json"),
    name = "openai/" + model;
  writeFileSync(
    metadata,
    JSON.stringify({
      [name]: {
        max_input_tokens: 32768,
        max_output_tokens: maxTokens,
        litellm_provider: "openai",
        mode: "chat",
      },
    }),
  );
  const attachments = [
    { id: "lock", args: { file: "uv.lock", sourceLines }, result: file },
    { id: "before", args: { file: "constraints.txt" }, result: before },
  ];
  const seed =
    parseInt(sha(JSON.stringify([source, trial])).slice(0, 8), 16) & 0x7fffffff;
  const result = await record(
    { settings, task, attachments, raw, seed },
    (port, url) =>
      run(
        guest,
        fresh,
        project,
        [
          "-IB",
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
          "--no-auto-lint",
          "--no-auto-test",
          "--chat-history-file",
          join(fresh, "chat"),
          "--input-history-file",
          join(fresh, "input"),
          "--model-metadata-file",
          metadata,
          "--chat-language",
          "English",
          "--model",
          name,
          "--edit-format",
          "whole",
          "--read",
          "uv.lock",
          "constraints.txt",
          "--message",
          task,
        ],
        {
          OPENAI_API_KEY: "local",
          OPENAI_API_BASE: url,
          LITELLM_LOCAL_MODEL_COST_MAP: "True",
          GIT_DIR: "/",
          GIT_PYTHON_REFRESH: "quiet",
          TIKTOKEN_CACHE_DIR: join(env, "tiktoken"),
          OPENBLAS_NUM_THREADS: "1",
          NO_COLOR: "1",
          COLUMNS: "4096",
        },
        port,
      ),
  );
  const files = readdirSync(project).sort();
  if (
    files.join(",") !== "constraints.txt,uv.lock" ||
    !lstatSync(lock).isFile() ||
    !lstatSync(target).isFile() ||
    lstatSync(target).size > 65536 ||
    readFileSync(lock, "utf8") !== file
  )
    throw Error("Unexpected project tree after edit.");
  const answer = readFileSync(target, "utf8");
  writeFileSync(
    join(raw, "disk.json"),
    JSON.stringify({ files, reference: sha(file), before, answer }) + "\n",
    { flag: "wx", mode: 0o600 },
  );
  return { ...result, answer };
}
