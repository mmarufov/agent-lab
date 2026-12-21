import { parse as parseModule } from "es-module-lexer/js";
import { checkGroups, checkLimits, type RunLimits } from "../../runner/src/limits";
import { checkCaseFields, checkForCredentials } from "../../contracts/src/portable";
import { frameworkAdapter, type Framework } from "./framework-template";
import { fileURLToPath } from "node:url";
import { embedded, invocation, option } from "./assets";
import { isUtf8 } from "node:buffer";
import { createHash, randomUUID } from "node:crypto";
import {
  accessSync,
  closeSync,
  constants,
  fstatSync,
  linkSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  renameSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { isBuiltin } from "node:module";
import { z } from "zod";
import { ollamaAdapter } from "./ollama-template";

function directory(name?: string) {
  if (name === undefined) return ".agent-lab/setup";
  if (!id.safeParse(name).success)
    throw Error(
      "Use a setup name of 1–80 letters, digits, underscores or hyphens starting with a letter or digit.",
    );
  return ".agent-lab/setups/" + name;
}
const examples = "agent-lab.cases.json";
const entryOptions = ["agent.mjs", "src/agent.mjs", "prompt.txt"];
const entryPattern = /^(?:[\w-][\w.-]*\/)*[\w-][\w.-]*\.(?:m?js|txt)$/;
const integrations = [
  "@anthropic-ai/sdk",
  "@anthropic-ai/claude-agent-sdk",
  "@earendil-works/pi-coding-agent",
  "@langchain/core",
  "@langchain/langgraph",
  "@openai/agents",
  "@openai/codex-sdk",
  "ai",
  "langchain",
  "openai",
  "ollama",
];
const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/);
const dataset = z.strictObject({
  trials: z.number().int().min(1).max(100).optional(),
  task: z.string().trim().min(1),
  requiredTools: z
    .array(z.string().regex(/^[A-Za-z0-9_-]{1,64}$/))
    .min(1)
    .max(32)
    .optional(),
  allowedAnswers: z.array(z.string().min(1)).min(1).max(1000).optional(),
  cases: z
    .array(
      z.strictObject({
        id: id.optional(),
        group: id.optional(),
        split: z.enum(["dev", "final"]).default("dev"),
        input: z.string(),
        expected: z.string(),
      }),
    )
    .min(1)
    .max(1000),
});

// Walk only explicitly selected project paths. Refuse links even in a parent
// directory, in particular for skill installation and copying a project entry.
function local(root: string, path: string, createParents = false) {
  const parts = path.split("/");
  let dir = root;
  for (const part of parts.slice(0, -1)) {
    dir = join(dir, part);
    const info = lstatSync(dir, { throwIfNoEntry: false });
    if (!info && createParents) mkdirSync(dir, { mode: 0o700 });
    else if (info && !info.isDirectory()) throw Error("Expected a real directory for " + path);
    else if (!info) return undefined;
  }
  const file = join(root, path);
  const info = lstatSync(file, { throwIfNoEntry: false });
  if (!info) return undefined;
  if (!info.isFile()) throw Error("Expected a regular file for " + path);
  return file;
}

// Check the closest existing ancestor before publishing a snapshot. Never
// create installation directories while planning or follow a project link.
function writableParent(root: string, path: string) {
  local(root, path);
  let parent = dirname(join(root, path));
  while (!lstatSync(parent, { throwIfNoEntry: false })) {
    const next = dirname(parent);
    if (parent === next) throw Error("Missing project directory.");
    parent = next;
  }
  accessSync(parent, constants.W_OK | constants.X_OK);
}

function read(root: string, path: string, limit = 1) {
  const file = local(root, path);
  if (!file) return;
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const { size } = fstatSync(fd);
    if (size > limit * 1024 * 1024) throw Error(path + " exceeds the " + limit + " MiB setup limit.");
    const bytes = Buffer.alloc(size);
    if (readSync(fd, bytes, 0, size, 0) !== size || fstatSync(fd).size !== size)
      throw Error("File changed during setup. Retry.");
    if (!isUtf8(bytes) || bytes.includes(0)) throw Error("Expected UTF-8 in " + path);
    return bytes.toString("utf8");
  } finally {
    closeSync(fd);
  }
}

const sha = (data: string) => createHash("sha256").update(data).digest("hex");
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const receipt = z.strictObject({
  version: z.literal(1),
  path: digest,
  source: digest,
  cases: digest.nullable(),
  model: digest.optional(),
  proposed: digest.optional(),
});

// Store only digests. Never treat project-controlled metadata as a path to
// inspect. A custom path can be rechecked by explicitly supplying --entry.
export function checkOrigin(root: string, entry?: string, name?: string, model?: string) {
  const setupDir = directory(name);
  const raw = read(root, setupDir + "/origin.json");
  if (raw === undefined) return null;
  let original: z.infer<typeof receipt>;
  try {
    original = receipt.parse(JSON.parse(raw));
  } catch {
    throw Error(
      "Invalid setup origin. Review " + setupDir + "/origin.json before running this snapshot.",
    );
  }
  if (model && sha(model) !== original.model)
    throw Error("Preserving the existing model. Use setup --name NAME for a new prompt study.");
  if (entry !== undefined && (!entryPattern.test(entry) || sha(entry) !== original.path))
    throw Error(
      "Preserving the existing setup. Use the original --entry or setup --name NAME for a fresh snapshot.",
    );
  const path = entry ?? entryOptions.find((name) => sha(name) === original.path);
  const current = path ? read(root, path) : undefined;
  const incoming = read(root, examples);
  const source = !path
    ? "unchecked"
    : current === undefined
      ? "missing"
      : sha(current) === original.source
        ? "unchanged"
        : "changed";
  const cases =
    incoming === undefined
      ? original.cases
        ? "missing"
        : "absent"
      : !original.cases
        ? "added"
        : sha(incoming) !== original.cases
          ? "changed"
          : "unchanged";
  const stale =
    source === "missing" || source === "changed" || (cases !== "absent" && cases !== "unchanged");
  const warning = stale
    ? "Saved setup differs from project files (entry " +
      source +
      ", " +
      examples +
      " " +
      cases +
      "). " +
      (cases === "added" ? "The original smoke probe has no labels. " : "") +
      "The saved snapshot is unchanged."
    : source === "unchecked"
      ? "Check the original custom entry with setup " +
        (name ? "--name " + name + " " : "") +
        "--entry FILE."
      : null;
  const candidate = original.proposed ? "snapshot" : null;
  return {
    source,
    cases,
    stale,
    warning:
      warning ??
      (candidate
        ? "The candidate is a snapshot. Use gate with --candidate FILE to verify current bytes."
        : null),
    entry: path,
    candidate,
  } as const;
}

// Display a checked relative name in follow-up commands. Snapshot drift checks
// still require the original path explicitly and never dereference this hint.
export function historyEntry(config: string, supplied?: string) {
  const root = process.cwd();
  const path = relative(root, resolve(config));
  if (!/^\.agent-lab\/(setup|setups\/[A-Za-z0-9][\w-]{0,79})\/lab\.json$/.test(path)) return;
  const raw = read(root, dirname(path) + "/origin.json");
  if (!raw) return;
  const origin = receipt.parse(JSON.parse(raw));
  const pointer = read(root, dirname(path) + "/followup.json");
  const value = supplied?.replace(/^\.\//, "") ?? (pointer ? z.string().regex(entryPattern).parse(JSON.parse(pointer)) : undefined);
  if (value) checkForCredentials(value);
  if (value && (!entryPattern.test(value) || sha(value) !== origin.path))
    throw Error("Use the original --entry for this snapshot.");
  return value ?? (entryOptions.some(p => sha(p) === origin.path) ? undefined : "FILE");
}

// Link start's single-arm dev run to this generated snapshot. Never treat a
// project-supplied run ID as a file path, or a solo run as a matched pair.
export function initialRun(config: string) {
  const root = process.cwd();
  const path = relative(root, resolve(config));
  if (!/^\.agent-lab\/(setup|setups\/[A-Za-z0-9][\w-]{0,79})\/lab\.json$/.test(path)) return;
  const dir = dirname(path);
  const pointer = read(root, dir + "/baseline-run.json");
  if (!pointer) return;
  const origin = receipt.parse(JSON.parse(read(root, dir + "/origin.json") ?? "null"));
  const saved = z
    .strictObject({ run: id, identity: digest, entry: z.string().regex(entryPattern).optional() })
    .parse(JSON.parse(pointer));
  // Use this only to render a copyable command, never to open project files.
  if (saved.entry && sha(saved.entry) !== origin.path)
    throw Error("Initial entry and setup receipt disagree.");
  const entry = saved.entry ?? entryOptions.find((p) => sha(p) === origin.path) ?? "FILE";
  checkForCredentials(entry);
  return { ...saved, entry, source: origin.source, args: option("config", path) + option("entry", entry) };
}

function write(root: string, path: string, contents: string) {
  writeFileSync(join(root, path), contents, { flag: "wx", mode: 0o600 });
}

function discover(root: string) {
  const manifests = [
    "package.json",
    "pyproject.toml",
    "requirements.txt",
    "go.mod",
    "Cargo.toml",
  ].filter((file) => local(root, file));
  const packages = read(root, "package.json");
  let frameworks: string[] = [];
  if (packages !== undefined) {
    try {
      const pkg = JSON.parse(packages);
      frameworks = integrations.filter((name) =>
        [pkg?.dependencies, pkg?.devDependencies].some((deps) => Object.hasOwn(deps ?? {}, name)),
      );
    } catch {
      throw Error("Invalid package.json. Check JSON syntax.");
    }
  }
  return { node: process.versions.node, platform: process.platform, manifests, frameworks };
}

type InstallOptions = { preview?: boolean; upgrade?: boolean };

// Only these fixed paths can be updated. Never load or run a previous install.
function planInstall(root: string, assets: string, repo: boolean, options: InstallOptions = {}) {
  const source = join(assets, repo ? "../../../.agents/skills/agent-lab/SKILL.md" : "SKILL.md");
  const skill = embedded?.["SKILL.md"] ?? readFileSync(source, "utf8");
  const skills = [".agents", ".claude"].map((dir) => dir + "/skills/agent-lab/SKILL.md");
  const target = (path: string, content: string, limit = 1) => {
    const before = read(root, path, limit);
    const action = before === undefined ? "create" : before === content ? "unchanged" : "replace";
    return { path, content, limit, before, action };
  };
  const plan = skills.map((path) => target(path, skill));
  if (embedded) {
    const ignore = ".agent-lab/.gitignore";
    if (!local(root, ignore))
      plan.unshift({ path: ignore, content: "*\n", limit: 1, before: undefined, action: "create" });
    const code = readFileSync(fileURLToPath(import.meta.url), "utf8");
    plan.push(target(".agent-lab/bin/agent-lab.mjs", code, 16));
  }
  const replacements = plan.filter((file) => file.action === "replace");
  if (replacements.length && !options.preview && !options.upgrade)
    throw Error(
      "Preserving a different " + replacements[0].path +
      ". Use install --preview to inspect changes, then install --upgrade to back up and replace.",
    );
  if (!options.preview)
    for (const file of plan)
      if (file.action !== "unchanged") writableParent(root, file.path);
  const backup = replacements.length ? ".agent-lab/backups/" + randomUUID() : null;
  if (backup && local(root, backup)) throw Error("Backup path already exists.");

  function apply() {
    if (options.preview) return null;
    if (backup) {
      local(root, backup, true);
      mkdirSync(join(root, backup), { mode: 0o700 });
      write(root, backup + "/.gitignore", "*\n");
      for (const { path, before } of replacements) {
        const saved = backup + "/" + path;
        local(root, saved, true);
        write(root, saved, before!);
      }
    }

    // Stage beside each destination so replacements are atomic per file.
    // Fresh files use exclusive publication to avoid overwriting a collision.
    const staged = new Map<string, string>();
    try {
      for (const { path, content, action } of plan) {
        if (action === "unchanged") continue;
        local(root, path, true);
        const tmp = path + "." + randomUUID() + ".tmp";
        write(root, tmp, content);
        staged.set(path, join(root, tmp));
      }
      for (const { path, before, content, limit } of plan) {
        const tmp = staged.get(path);
        if (!tmp) continue;
        const current = read(root, path, limit);
        if (current === content) continue; // setup may have created .gitignore
        if (current !== before) throw Error(path + " changed during install. Preview again.");
        if (before === undefined) linkSync(tmp, join(root, path));
        else {
          renameSync(tmp, join(root, path));
          staged.delete(path);
        }
      }
    } catch (error) {
      if (backup)
        throw Error("Install interrupted. Previous files saved in " + backup + ". Preview again.", {
          cause: error,
        });
      throw error;
    } finally {
      for (const tmp of staged.values()) unlinkSync(tmp);
    }
    return backup;
  }
  const files = plan.map(({ path, action, before, content }) => ({
    path,
    action,
    previousSha256: before === undefined ? null : sha(before),
    sha256: sha(content),
  }));
  return { skills, files, apply, requiresUpgrade: !!backup };
}

// Retire only the three fixed files matching this exact installer. Preserve
// locally edited recipes and retain every version, report and log.
export function uninstall(apply?: string) {
  if (!embedded) throw Error("Use the same portable or npm executable that installed this project.");
  const root = process.cwd();
  const skill = embedded["SKILL.md"];
  const cli = ".agent-lab/bin/agent-lab.mjs";
  const code = readFileSync(fileURLToPath(import.meta.url), "utf8");
  const current = read(root, cli, 16);
  if (current !== code)
    throw Error("No matching project executable. Use the trusted installer of the same version.");
  const paths = [".agents/skills/agent-lab/SKILL.md", ".claude/skills/agent-lab/SKILL.md", cli];
  const files = paths.map(path => {
    const contents = read(root, path, path === cli ? 16 : 1);
    const matches = contents === (path === cli ? code : skill);
    return { path, action: matches ? "move" : contents === undefined ? "absent" : "keep edited",
      hash: contents === undefined ? null : sha(contents) };
  });
  const digest = sha(JSON.stringify({ root, files }));
  const preview = apply === undefined;
  const backup = preview ? null : ".agent-lab/backups/uninstalled-" + randomUUID();
  if (backup) {
    if (apply !== digest) throw Error("Installation changed. Preview uninstall again.");
    local(root, backup, true);
    mkdirSync(join(root, backup), { mode: 0o700 });
    write(root, backup + "/.gitignore", "*\n");
    for (const file of files) {
      if (file.action !== "move") continue;
      const saved = backup + "/" + file.path;
      local(root, saved, true);
      const path = local(root, file.path);
      const value = read(root, file.path, file.path === cli ? 16 : 1);
      if (!path || value === undefined || sha(value) !== file.hash)
        throw Error("Installation changed. Inspect " + backup + " and preview again.");
      renameSync(path, join(root, saved));
    }
  }
  return {
    result: { preview, files, backup, ...(preview && { digest }) },
    text: [
      preview ? "Uninstall preview • No files changed." : "Moved matching files to " + backup,
      ...files.map(f => f.action + " • " + f.path),
      "Experiment data, backups and edited files stay in place.",
      ...(preview ? ["After review, repeat uninstall with --apply " + digest] : []),
    ].join("\n"),
    exitCode: 0,
  };
}

export function install(assets: string, repo: boolean, options: InstallOptions = {}) {
  const root = process.cwd();
  const detected = discover(root);
  const { skills, files, apply, requiresUpgrade } = planInstall(root, assets, repo, options);
  const preview = !!options.preview;
  const command = embedded ? "node .agent-lab/bin/agent-lab.mjs" : "agent-lab";
  const followUp = local(root, "lab.json")
    ? " doctor --config lab.json"
    : local(root, examples)
      ? " setup"
      : " cases";
  const changed = files.some((f) => f.action !== "unchanged");
  const next = preview && changed
    ? "Run this same executable with install" + (requiresUpgrade ? " --upgrade" : "") + "."
    : command + followUp;
  const backup = apply();
  return {
    result: { command, skills, detected, preview, files, backup, next },
    text: [
      preview
        ? "Install preview. No files changed."
        : changed
          ? "Installed project skills for Codex and Claude Code. No agent code was executed."
          : "The project skills and tools are already up to date.",
      ...files.map((f) => f.action + " • " + f.path),
      ...(backup ? ["Previous files saved in " + backup + ". Reload your coding agent’s skills."] : []),
      ...(detected.frameworks.length ? ["Detected • " + detected.frameworks.join(", ")] : []),
      "Next: " + next,
    ].join("\n"),
    exitCode: 0,
  };
}

// The host must never import the user's module. Append a static self import
// in the single-file guest so exports keep working on both sandbox backends.
const guest = `
import * as __agentLabTarget from "./guest.mjs";
import { readFileSync as __agentLabRead } from "node:fs";
{
  const run = __agentLabTarget.default ?? __agentLabTarget.run ?? __agentLabTarget.agent;
  if (typeof run !== "function") throw Error("Export a default, run or agent function.");
  const { input, task } = JSON.parse(__agentLabRead(0, "utf8"));
  const value = await run(input, task);
  const result = typeof value === "string" ? { answer: value } : value;
  if (typeof result?.answer !== "string") throw Error("Return a string or { answer: string }.");
  process.stdout.write(JSON.stringify(result));
}
`;

export const adapter = `import { writeFileSync, chmodSync } from "node:fs";
import { join } from "node:path";
export async function doctor() { return "standalone-esm/1"; }
export async function invoke({ code, cwd, home, source, task, execute }) {
  const entry = join(cwd, "guest.mjs");
  writeFileSync(entry, code + ${JSON.stringify(guest)}, { flag: "wx" });
  chmodSync(entry, 0o644);
  const input = JSON.parse(source.slice(6));
  if (typeof input !== "string") throw Error("Expected a JSON string after L0001.");
  const result = JSON.parse(await execute({ cwd, home, entry, stdin: JSON.stringify({ input, task }) }));
  return {
    answer: result.answer, usage: result.usage ?? null, calls: result.calls ?? 0,
    tools: [{ id: "input", name: "read", args: {}, result: source, sent: null, error: false }],
    events: ["tool input", "settled"],
  };
}
`;

export function grader(allowed?: string[], requiredTools: string[] = []) {
  return String.raw`import { readFileSync } from "node:fs";
const vocabulary = ${JSON.stringify(allowed ?? null)};
const { source, labels, answer, tools } = JSON.parse(readFileSync(0, "utf8"));
const requiredTools = ${JSON.stringify(requiredTools)};
const actions = requiredTools.map(name=>({
 name:"tool:"+name,pass:tools.slice(1).some(t=>t.name===name && !t.error && typeof t.sent==="string" && t.sent.trim() && t.result===t.sent),
 detail:"Required tool call and a matching result sent back to the model. External state was not checked."
}));
const labeled = typeof labels.expected === "string";
const format = vocabulary === null ? typeof answer === "string" : vocabulary.includes(answer);
if (vocabulary && labeled && !vocabulary.includes(labels.expected)) throw Error("Expected answer is outside allowedAnswers.");
const matched = labeled && format && answer === labels.expected;
const correct = matched && actions.every(c=>c.pass);
const input = tools[0];
const prompt = input?.name === "attachment";
const lines = source.replace(/\n$/, "").split("\n").map(row => row.replace(/^L\d+ /, ""));
const content = lines.join("\n") + (source.endsWith("\n") ? "\n" : "");
const citations = prompt ? input.result === content && input.sent === content : input?.result === source;
const index = lines.findIndex(row => row.trim().length);
if (index < 0) throw Error("Expected nonempty case input.");
console.log(JSON.stringify({
  correct, citations, format, unsupported: !format, abstained: false,
  checks: [
    { name: "labeled", pass: labeled, detail: "Independent expected answer supplied" },
    ...actions,
    { name: "answer", pass: matched, detail: !labeled ? "Unscored probe. Supply an independent expected string." : matched ? "Exact match to the independent label" : "Returned text differs from the independent label." },
    { name: "input", pass: citations, detail: "Original input matched the execution record" },
    { name: "format", pass: format, detail: !vocabulary ? "String only. No vocabulary constraint configured." : format ? "Answer belongs to allowedAnswers" : "Returned text is outside allowedAnswers." }
  ],
  refs: citations ? [{ line: index + 1, quote: Array.from(lines[index].trim().slice(0, 512)).slice(0, 240).join(""), toolId: "input" }] : [],
}));
`;
}

type Row = {
  id: string;
  group: string;
  split: "dev" | "final";
  input: string;
  expected: string | null;
};
function cases(raw?: string): {
  task: string;
  trials?: number;
  allowedAnswers?: string[];
  requiredTools?: string[];
  cases: Row[];
} {
  if (raw === undefined)
    return {
      task: "Smoke probe only. Replace the input and null label before scoring.",
      cases: [{ id: "probe", group: "probe", split: "dev", input: "Hello", expected: null }],
    };
  try {
    const data = dataset.parse(JSON.parse(raw));
    const rows = data.cases.map((row, i) => {
      const id = row.id ?? "case-" + (i + 1);
      return { ...row, id, group: row.group ?? id };
    });
    const dev = new Set(rows.filter((r) => r.split === "dev").map((r) => r.group.toLowerCase()));
    if (dev.size === 0 || rows.some((r) => r.split === "final" && dev.has(r.group.toLowerCase())))
      throw Error();
    if (
      new Set(rows.map((c) => c.id.toLowerCase())).size !== rows.length ||
      new Set(rows.map((c) => c.input)).size !== rows.length
    )
      throw Error();
    return {
      task: data.task,
      trials: data.trials,
      allowedAnswers: data.allowedAnswers,
      requiredTools: data.requiredTools,
      cases: rows,
    };
  } catch {
    throw Error(
      "Expected " +
        examples +
        ' like {"task":"Uppercase","cases":[{"input":"a","expected":"A"}]}. Use unique inputs, unique IDs, dev examples and disjoint dev/final groups.',
    );
  }
}

function numbered(input: string, code: string) {
  const lines = input.replace(/\n$/, "").split("\n");
  if (!lines.at(-1)?.trim() || input.includes("\0") || Buffer.byteLength(code + input) > 7000)
    throw Error(
      "Prompt cases require valid text with no trailing blank lines. Limit prompt plus input to 7000 UTF-8 bytes.",
    );
  return (
    lines.map((row, i) => "L" + String(i + 1).padStart(4, "0") + " " + row).join("\n") +
    (input.endsWith("\n") ? "\n" : "")
  );
}

// Only module syntax, never comment text or strings. No resolution or execution.
function moduleImports(code: string) {
  try {
    return parseModule(code)[0].flatMap(({ n, d }) => n && d !== -2 ? [n] : []);
  } catch {
    return [];
  }
}

function importAdvisory(code: string) {
  for (const name of moduleImports(code)) {
    if (!isBuiltin(name))
      return "Possible external imports. Only one file is available in the sandbox. Bundle dependencies first, then use setup --name bundled --entry agent-bundle.mjs. See agent-lab guide.";
  }
  return null;
}

const sdks = {
  langgraph: "@langchain/langgraph",
  "openai-agents": "@openai/agents",
  "vercel-ai": "ai",
} as const;
export function frameworkName(value: string): Framework {
  if (!Object.hasOwn(sdks, value))
    throw Error(
      "Choose --framework langgraph, openai-agents or vercel-ai. For OpenClaw use init --framework openclaw.",
    );
  return value as Framework;
}
function detectFramework(code: string) {
  const names = new Set(moduleImports(code));
  const found = (Object.keys(sdks) as Framework[]).filter((key) => names.has(sdks[key]));
  if (found.length > 1) throw Error("Multiple SDKs detected. Choose one with --framework.");
  return found[0];
}
type Connection = RunLimits & {
  model?: string;
  framework?: string;
  objective?: string;
  port?: string;
  candidate?: string;
  hypothesis?: string;
};

function connect(root: string, setupDir: string, file: string, options: Connection, install?: () => void) {
  const { model, hypothesis, objective } = options;
  if (!entryPattern.test(file))
    throw Error("Choose a relative, non-hidden .mjs, .js or .txt entry inside this project.");
  const prompt = file.endsWith(".txt");
  const code = read(root, file);
  if (prompt && options.framework) throw Error("Frameworks require an ESM entry, not a prompt.");
  const framework = options.framework === "standalone" ? undefined : options.framework
    ? frameworkName(options.framework)
    : !prompt && code
      ? detectFramework(code)
      : undefined;
  const provider = prompt || !!framework;
  if (
    model &&
    (!provider || !/^[\w.-]+(?:\/[\w.-]+)?(?::[\w.-]+)?$/.test(model) || /cloud/i.test(model))
  )
    throw Error(
      "--model needs a .txt prompt or supported framework and a locally installed Ollama model name.",
    );
  const port = options.port === undefined ? 11434 : Number(options.port);
  if (
    options.port !== undefined &&
    (!provider || !/^\d+$/.test(options.port) || port < 1024 || port > 65535)
  )
    throw Error("Use --port 1024–65535 for a local prompt or SDK.");
  if (objective && objective !== "reliability" && objective !== "efficiency")
    throw Error("Choose --objective reliability or efficiency.");
  if (!code?.trim()) throw Error("No nonempty module at " + file);
  const change = options.candidate?.replace(/^\.\//, "");
  let candidate = code;
  if (change !== undefined) {
    if (!entryPattern.test(change) || prompt !== change.endsWith(".txt"))
      throw Error("Choose a project-relative --candidate with the same entry type.");
    const proposed = read(root, change);
    if (!proposed?.trim() || proposed === code) throw Error("Supply a nonempty, changed --candidate.");
    if (!hypothesis?.trim()) throw Error("Describe the change with --hypothesis TEXT.");
    candidate = proposed;
  }
  const datasetText = read(root, examples);
  if (change && !datasetText)
    throw Error("Supply independent labels in agent-lab.cases.json first. See agent-lab cases --help.");
  const data = cases(datasetText);
  checkGroups(data.cases);
  if (data.cases.some((c) => !c.input.trim() || (c.expected !== null && !c.expected.trim())))
    throw Error("Use nonempty input and expected text for each labeled case.");
  // Offline ESM uses JSON strings and preserves escaped NUL in exact inputs and labels.
  checkCaseFields(
    [
      data.task,
      ...data.cases.flatMap((c) => [c.id, c.group, c.input, c.expected ?? ""]),
      ...(data.allowedAnswers ?? []),
      ...(data.requiredTools ?? []),
      hypothesis ?? "",
    ],
    !provider,
  );
  checkForCredentials(file);
  checkForCredentials(code);
  checkForCredentials(candidate);
  const vocabulary = data.allowedAnswers;
  if (
    data.requiredTools &&
    (!framework || new Set(data.requiredTools).size !== data.requiredTools.length)
  )
    throw Error("requiredTools needs unique tool names and a supported SDK integration.");
  if (
    vocabulary &&
    (new Set(vocabulary).size !== vocabulary.length ||
      data.cases.some((c) => !vocabulary.includes(c.expected!)))
  )
    throw Error("Use unique allowedAnswers and an expected answer from that list for every case.");
  // Refuse an over-budget start before creating a snapshot or installing skills.
  const trials = data.trials ?? (provider && data.cases[0].expected !== null ? 3 : 1);
  const planned = data.cases.filter(c => c.split === "dev").length * trials * (change ? 2 : 1);
  checkLimits(options, planned, provider);
  if (data.cases.length * trials > 10000) throw Error("Use at most 10000 trials per arm.");
  const longest = Buffer.byteLength(candidate) > Buffer.byteLength(code) ? candidate : code;
  if (prompt && Buffer.byteLength(longest) > 6500) throw Error("Limit the prompt to 6500 UTF-8 bytes.");
  const inputs = data.cases.map(({ input }) =>
    provider ? numbered(input, prompt ? longest : "") : "L0001 " + JSON.stringify(input) + "\n",
  );
  const rows = data.cases.map(({ id, group, split }, i) => ({
    id,
    group,
    split,
    source: "input-" + (i + 1) + ".txt",
    labels: "label-" + (i + 1) + ".json",
  }));
  const ignored = local(root, ".agent-lab/.gitignore", true);
  if (setupDir.startsWith(".agent-lab/setups/")) local(root, ".agent-lab/setups/.gitignore", true);
  if (lstatSync(join(root, setupDir), { throwIfNoEntry: false }))
    throw Error("Preserving existing " + setupDir + ". Review incomplete setup before retrying.");
  if (!ignored) write(root, ".agent-lab/.gitignore", "*\n");
  const ext = prompt ? ".txt" : ".mjs";
  const staging = setupDir + "-" + randomUUID() + ".tmp";
  mkdirSync(join(root, staging), { mode: 0o700 });
  const put = (name: string, contents: string) => write(root, staging + "/" + name, contents);
  try {
    put(".gitignore", "*\n");
    // Metadata for rendering commands only. Never open a file named by it.
    if (!entryOptions.includes(file)) put("followup.json", JSON.stringify(file) + "\n");
    put(
      "origin.json",
      JSON.stringify({
        version: 1,
        path: sha(file),
        source: sha(code),
        cases: datasetText === undefined ? null : sha(datasetText),
        ...(model && { model: sha(model) }),
        ...(change && { proposed: sha(candidate) }),
      }) + "\n",
    );
    put("base" + ext, code);
    put("candidate" + ext, candidate);
    put("adapter.mjs", framework ? frameworkAdapter : prompt ? ollamaAdapter : adapter);
    put("grade.mjs", grader(vocabulary, data.requiredTools));
    rows.forEach(({ source, labels }, i) => {
      const { expected } = data.cases[i];
      put(source, inputs[i]);
      put(labels, JSON.stringify({ expected }) + "\n");
    });
    put(
      "lab.json",
      JSON.stringify(
        {
          version: 1,
          task: data.task,
          ...(objective === "reliability" && { objective }),
          measurement: provider ? "provider" : "instrumented",
          adapter: "adapter.mjs",
          ...(provider && {
            settings: {
              port,
              model: model ?? null,
              ...(framework && { framework, modules: "node_modules" }),
            },
          }),
          base: "base" + ext,
          candidate: "candidate" + ext,
          verifier: "grade.mjs",
          hypothesis: hypothesis ?? "Describe the candidate change before comparing.",
          timeoutMs: provider ? 120000 : 10000,
          trials,
          cases: rows,
        },
        null,
        2,
      ) + "\n",
    );
    if (lstatSync(join(root, setupDir), { throwIfNoEntry: false }))
      throw Error("Setup already exists. Choose a new name.");
    // A failed optional install must leave the setup name available for retry.
    install?.();
    renameSync(join(root, staging), join(root, setupDir));
  } catch (error) {
    rmSync(join(root, staging), { recursive: true, force: true });
    throw error;
  }
  return {
    entry: file,
    cases: rows.length,
    labeled: data.cases[0].expected !== null,
    warning: provider ? null : (importAdvisory(code) ?? importAdvisory(candidate)),
    paired: !!change,
    requiredTools: data.requiredTools,
    needsModel: provider && !model,
    vocabularyChecked: Boolean(vocabulary),
    mode: framework ?? (prompt ? "ollama" : "standalone"),
    candidate: setupDir + "/candidate" + ext,
  };
}

export function setup(
  options: Connection & {
    assets: string;
    repo: boolean;
    entry?: string;
    name?: string;
    skills?: boolean;
    starting?: boolean;
    cwd?: string;
  },
) {
  const root = options.cwd ?? process.cwd();
  const setupDir = directory(options.name);
  const generated = setupDir + "/lab.json";
  const detected = discover(root);
  const existing = (options.name ? [generated] : ["lab.json", generated]).find((path) =>
    local(root, path),
  );
  const entries =
    existing || options.entry
      ? []
      : (options.framework
          ? entryOptions.slice(0, 2)
          : options.model && local(root, "prompt.txt")
            ? ["prompt.txt"]
            : entryOptions
        ).filter((path) => local(root, path));
  const entry = options.entry?.replace(/^\.\//, "") ?? (entries.length === 1 ? entries[0] : undefined);
  if (options.entry !== undefined && !entry) throw Error("Choose a project-relative entry file.");
  const origin = existing === generated ? checkOrigin(root, entry, options.name, options.model) : null;
  if (existing && !origin && entry)
    throw Error("Preserving " + existing + ". Omit --entry to use the existing setup.");
  if (options.model && !origin && (!entry || existing))
    throw Error(
      "Use --model with a new .txt prompt. Existing configurations keep their settings.model.",
    );
  if (
    (existing || !entry) &&
    [options.framework, options.port, options.objective, options.candidate, options.hypothesis].some(
      (v) => v !== undefined,
    )
  )
    throw Error("Use these options on a fresh snapshot. Supply --entry FILE and an unused --name NAME.");
  const install = options.skills ? planInstall(root, options.assets, options.repo) : undefined;
  if (!existing && entry) {
    writableParent(root, generated);
    if (options.starting && options.candidate) {
      writableParent(root, ".agent-lab/history/.gitignore");
      writableParent(root, ".agent-lab/history/" + sha(generated) + "/.writer");
    }
  }
  const created = !existing && entry ? connect(root, setupDir, entry, options, install?.apply) : undefined;
  const config = existing ?? (created ? generated : null);
  if (!created) install?.apply();
  const skills = install?.skills ?? [];
  const prefix = invocation + " setup" + (options.name ? " --name " + options.name : "");
  const check = entry && !entryOptions.includes(entry) ? option("entry", entry) : "";
  const next =
    origin?.source === "unchecked"
      ? prefix + " --entry FILE"
      : origin?.stale
        ? invocation + " setup --name NAME" + option("entry", origin.entry!)
        : created?.warning
          ? invocation + " guide"
          : config
            ? created?.mode === "standalone"
              ? invocation + " run --variant base --config " + config + check
              : invocation + " doctor --config " + config + check
            : entries.length > 1
              ? prefix + option("entry", entries[0])
              : invocation + " guide";
  const status = created ? "created" : existing ? "existing" : "discovery";
  const text = [
    "Node " +
      detected.node +
      " • " +
      [detected.platform, ...detected.manifests, ...detected.frameworks].join(" • "),
    skills.length && "Project skills ready for Codex and Claude Code.",
    skills.length && embedded && "Local CLI ready. Run node .agent-lab/bin/agent-lab.mjs --help",
    created &&
      "Copied " +
        entry +
        " into " +
        setupDir +
        " • " +
        created.cases +
        (created.cases === 1 ? " case." : " cases."),
    created &&
      !created.labeled &&
      "Unscored smoke probe. Add agent-lab.cases.json, then run setup --name labeled" +
        option("entry", created.entry) +
        ".",
    created?.labeled &&
      !created.vocabularyChecked &&
      "Exact answers only. For closed categories, add a vocabulary check to grade.mjs before iterating.",
    created &&
      !created.requiredTools &&
      "The generated verifier checks text only. For a write audit try agent-lab init --effects outbox.",
    created?.requiredTools &&
      "Checks exact text and required tool messages. Verify external writes independently.",
    created &&
      !options.hypothesis &&
      "Before comparing, set hypothesis in " + config + " to describe the change.",
    existing && "Found " + config + ". Existing files preserved.",
    origin?.warning,
    options.name && config && "Use --config " + config + " for this named snapshot.",
    config && "Review the verifier and any adapter before running. Setup did not execute project code.",
    created?.warning,
    created?.needsModel &&
      "Set settings.model in " + config + " to an installed local Ollama model before running.",
    created &&
      !["ollama", "standalone"].includes(created.mode) &&
      "Using " +
        created.mode +
        " with local Ollama and the installed project node_modules. See agent-lab guide.",
    created?.mode === "standalone" &&
      !created.paired &&
      "Standalone ESM only. Edit candidate.mjs after measuring the baseline. Usage is unconfirmed.",
    created?.mode === "ollama" &&
      !created.paired &&
      "Ollama on 127.0.0.1 only. Check settings.model and port, then edit candidate.txt after measuring the baseline.",
    !config &&
      (entries.length > 1
        ? "Choose one of " + entries.join(", ") + " with --entry."
        : "No connected agent. Use setup --entry FILE.mjs for an offline function or setup --entry prompt.txt --model MODEL for local Ollama."),
    "Next: " + next,
  ]
    .filter(Boolean)
    .join("\n");
  return {
    result: { status, detected, skills, config, entries, created: created ?? null, origin, next },
    text,
    exitCode: origin?.stale ? 2 : 0,
  };
}
