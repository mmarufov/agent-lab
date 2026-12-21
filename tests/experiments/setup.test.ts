import { fixtureEnv } from "./host.fixture";
import { dockerImage } from "../../packages/runner/src/sandbox";
import { spawn, spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { once } from "node:events";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { checkOrigin, setup } from "../../packages/cli/src/setup";

const scratch =
  process.env.RUNNER_TEMP ||
  (existsSync("../.context/tmp") ? resolve("../.context/tmp") : tmpdir());
const assets = resolve("packages/cli/src");
const tsx = createRequire(import.meta.url).resolve("tsx");
let root: string;
beforeEach(() => {
  root = mkdtempSync(join(scratch, "setup-"));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));
const file = (path: string) => join(root, path);
const write = (path: string, contents: string) => writeFileSync(file(path), contents);
const read = (path: string) => readFileSync(file(path), "utf8");
const start = (options: { entry?: string; model?: string; name?: string; skills?: boolean } = {}) =>
  setup({ cwd: root, assets, repo: true, ...options });
const agent =
  "export default async function run(input, task) { return task + input.toUpperCase(); }\n";
const generated = ".agent-lab/setup/";
const config = generated + "lab.json";

it("discovers supported dependencies without running hooks or printing project data", () => {
  write(".env", "do-not-print");
  write(
    "package.json",
    JSON.stringify({
      scripts: { install: "touch should-not-run" },
      dependencies: { openai: "do-not-print", "@private/pkg": "private" },
    }),
  );
  write("pyproject.toml", "do-not-print");
  const before = readdirSync(root);
  const output = start();
  expect(output.result).toMatchObject({
    status: "discovery",
    config: null,
    detected: {
      manifests: ["package.json", "pyproject.toml"],
      frameworks: ["openai"],
    },
  });
  expect(JSON.stringify(output)).not.toMatch(/do-not-print|private/);
  expect(readdirSync(root)).toEqual(before);
});

it("leaves existing configuration and credentials untouched and installs idempotent local skills", () => {
  write("lab.json", "sensitive");
  write("agent.mjs", "invalid JS");
  const existing = start({ skills: true });
  expect(existing.result).toMatchObject({ config: "lab.json", status: "existing" });
  expect(existing.result.skills).toHaveLength(2);
  for (const path of existing.result.skills) expect(read(path)).toBe(readFileSync(path, "utf8"));
  expect(start({ skills: true })).toEqual(existing);
  const existingSkill = existing.result.skills[0];
  write(existingSkill, "custom recipe");
  expect(() => start({ skills: true })).toThrow(/different/);
  expect(read(existingSkill)).toBe("custom recipe");
  expect(() => start({ entry: "agent.mjs" })).toThrow(/Preserving/);
  expect(read("lab.json")).toBe("sensitive");
  expect(existsSync(file(generated))).toBe(false);
});

it("requires selection when multiple entries exist, copies exact source and never runs it", () => {
  mkdirSync(file("src"));
  write("agent.mjs", "throw Error('unsafe');");
  write("src/agent.mjs", agent);
  expect(start().result.entries).toEqual(["agent.mjs", "src/agent.mjs"]);
  const result = start({ entry: "./src/agent.mjs" });
  expect(result.result).toMatchObject({
    status: "created",
    config,
    created: { entry: "src/agent.mjs", cases: 1, labeled: false },
  });
  expect(read(generated + "base.mjs")).toEqual(agent);
  expect(read(generated + "candidate.mjs")).toEqual(agent);
  expect(JSON.parse(read(generated + "label-1.json"))).toEqual({ expected: null });
  expect(read(generated + ".gitignore")).toContain("*");
  write(generated + "candidate.mjs", "user edit");
  expect(start().result.status).toBe("existing");
  expect(read(generated + "candidate.mjs")).toBe("user edit");
  expect(read("src/agent.mjs")).toBe(agent);
});

it("rejects traversal, oversized inputs, secret filenames, symlink escapes and partial setup", () => {
  for (const entry of ["../outside.mjs", "/tmp/wrong.mjs", ".env", "./.secrets/key.mjs"])
    expect(() => start({ entry })).toThrow(/non-hidden/);
  write("agent.mjs", "a".repeat(1024 * 1024 + 1));
  expect(() => start()).toThrow(/1 MiB/);
  write("agent.mjs", agent);
  mkdirSync(file("outside"));
  symlinkSync(file("outside"), file(".agent-lab"));
  expect(() => start()).toThrow(/real directory/);
  rmSync(file(".agent-lab"));
  mkdirSync(file(generated), { recursive: true });
  write(generated + "base.mjs", "do not replace");
  expect(() => start()).toThrow(/incomplete setup/);
  expect(read(generated + "base.mjs")).toEqual("do not replace");
  write("lab.json", "{}");
  symlinkSync(file("outside"), file(".claude"));
  expect(() => start({ skills: true })).toThrow(/real directory/);
  expect(existsSync(file(".agents"))).toBe(false);
  expect(readdirSync(file("outside"))).toEqual([]);
});

it("fails before writing on invalid case sets and redacts private values", () => {
  write("agent.mjs", agent);
  for (const cases of [
    [],
    [{ input: "hidden" }],
    [
      { input: "hidden", expected: "ok", id: "a" },
      { input: "two", expected: "no", id: "A" },
    ],
    [
      { input: "hidden", expected: "ok" },
      { input: "hidden", expected: "no" },
    ],
  ]) {
    write("agent-lab.cases.json", JSON.stringify({ task: "Task", cases }));
    expect(() => start()).toThrow(/agent-lab.cases.json/);
    expect(() => start()).not.toThrow(/hidden/);
  }
  expect(existsSync(file(".agent-lab"))).toBe(false);
});

// Run project code only in the portable Agent Lab sandbox. CI Linux
// without the Docker image still exercises the discovery and file safety tests.
const supportsGuest =
  process.platform === "darwin" ||
  (process.platform === "linux" &&
    spawnSync("docker", ["image", "inspect", dockerImage]).status === 0);
function cli(...args: string[]) {
  const cmd = spawnSync(
    process.execPath,
    ["--import", tsx, resolve("scripts/lab.ts"), ...args, "--config", config, "--json"],
    { cwd: root, encoding: "utf8", timeout: 30000 },
  );
  expect(cmd.error).toBeUndefined();
  const data = JSON.parse(cmd.stdout);
  expect(data.error).toBeUndefined();
  return data;
}
it.runIf(supportsGuest)(
  "gives a completed start one follow-up instead of suggesting another baseline run",
  () => {
    write("agent.mjs", "export default input => input");
    write("fix.mjs", "export default input => input.toUpperCase()");
    write("agent-lab.cases.json", JSON.stringify({
      task: "Uppercase",
      cases: [
        { id: "same", input: "ABC", expected: "ABC" },
        { id: "repair", input: "abc", expected: "ABC" },
      ],
    }));
    const measure = (...args: string[]) => {
      const cmd = spawnSync(process.execPath, [
        "--import", tsx, resolve("scripts/lab.ts"), "start", "--entry", "agent.mjs", ...args, "--json",
      ], { cwd: root, encoding: "utf8", timeout: 30000 });
      expect(cmd.error).toBeUndefined();
      const { result } = JSON.parse(cmd.stdout);
      expect(result, cmd.stderr).toMatchObject({ executed: true });
      expect(result.setup).not.toHaveProperty("next");
      return result;
    };
    const solo = measure();
    expect(solo.next).toContain("agent-lab iterate --config " + config);
    const { stdout } = spawnSync(process.execPath, [
      "--import", tsx, resolve("scripts/lab.ts"), "inspect", solo.baseline.run,
    ], { cwd: root, encoding: "utf8", timeout: 5000 });
    expect(stdout).toContain("Next: agent-lab inspect " + solo.baseline.run + " --case repair");
    const paired = measure("--name", "sku", "--candidate", "fix.mjs", "--hypothesis", "Uppercase");
    expect(paired.next).toBe("agent-lab history --config .agent-lab/setups/sku/lab.json");
    expect(paired.decision.evidence.focus).toEqual({ caseId: "repair", trial: 1 });
  },
  90000,
);

it.runIf(supportsGuest)(
  "measures actual ESM exports, separates input from labels and catches a bad patch",
  () => {
    const cases = [
      { id: "simple", input: "x", expected: "letter-X" },
      { id: "newline", input: "A\n\rB\u0000", expected: "letter-A\n\rB\u0000" },
    ];
    write("agent.mjs", agent);
    write("agent-lab.cases.json", JSON.stringify({ task: "letter-", cases }));
    const initial = start();
    expect(initial.result.created).toMatchObject({ labeled: true, cases: 2 });
    const baseline = cli("run", "--variant", "base");
    expect(baseline.exitCode).toBe(0);
    expect(baseline.result.attempts[0]).toMatchObject({
      verified: true,
      calls: 0,
      usage: null,
      tools: [{ id: "input", sent: null }],
    });
    expect(JSON.stringify(baseline)).not.toContain('"expected"');
    write(
      generated + "candidate.mjs",
      "export const run = (input, task) => ({answer: task + input, usage: null});",
    );
    const comparison = cli("pair");
    expect(comparison.result.regressions).toEqual(["simple"]);
    expect(comparison.result.totals.candidate.verified).toBe(1);
    expect(comparison.result.verdict).toBe("reject");
    expect(read("agent.mjs")).toBe(agent);
  },
  90000,
);

it.runIf(supportsGuest)(
  "keeps a smoke probe unverified even when a working agent answers",
  () => {
    write("agent.mjs", "export function agent(input) { return input; }");
    start();
    const baseline = cli("run", "--variant", "base");
    expect(baseline.exitCode).toBe(2);
    expect(baseline.result.attempts[0]).toMatchObject({
      answer: "Hello",
      status: "complete",
      verified: false,
      grade: {
        correct: false,
        checks: [
          { name: "labeled", pass: false },
          { name: "answer", pass: false },
          { name: "input", pass: true },
          { name: "format", pass: true },
        ],
      },
    });
  },
  30000,
);

it("generates disjoint prompt splits with independent checks and no endpoint in setup", () => {
  write("prompt.txt", "Respond in uppercase.\n");
  const cases = [
    { id: "a", input: "My issue\nline two\n", expected: "OK", group: "one" },
    { id: "b", input: "Another", expected: "safe", group: "two", split: "final" },
  ];
  write("agent-lab.cases.json", JSON.stringify({ task: "Reply", cases }));
  expect(() => start({ model: "gpt:cloud" })).toThrow(/local/);
  expect(() => start({ model: "http://example.org" })).toThrow(/local/);
  expect(() => start({ entry: "agent.mjs", model: "qwen3" })).toThrow(/prompt/);
  const output = start({ model: "qwen3" });
  expect(start({ model: "qwen3" }).result.status).toBe("existing");
  expect(() => start({ model: "other-model" })).toThrow(/existing model/);
  expect(output.result.created).toMatchObject({ entry: "prompt.txt", cases: 2, mode: "ollama" });
  expect(JSON.stringify(output)).not.toContain("Another");
  const plan = JSON.parse(read(config));
  expect(plan).toMatchObject({
    measurement: "provider",
    trials: 3,
    settings: { model: "qwen3", port: 11434 },
    cases: [
      { id: "a", split: "dev" },
      { id: "b", split: "final" },
    ],
  });
  expect(read(generated + "input-1.txt")).toBe("L0001 My issue\nL0002 line two\n");
  expect(read(generated + "base.txt")).toBe(read("prompt.txt"));
  expect(read(generated + "label-2.json")).toBe('{"expected":"safe"}\n');
  expect(read(config)).not.toContain("safe");
});

it("does not leak closely related examples across splits", () => {
  write("prompt.txt", "Classify");
  const cases = [
    { input: "Hello", expected: "OK", group: "incident" },
    { input: "Hello again", expected: "OK", group: "incident", split: "final" },
  ];
  write("agent-lab.cases.json", JSON.stringify({ task: "Reply", cases }));
  expect(() => start()).toThrow(/disjoint/);
  expect(existsSync(file(config))).toBe(false);
});

// A loopback protocol double exercises the complete CLI and independent
// grader without requiring an installed model or incurring inference costs.
it.runIf(supportsGuest)(
  "pins local identity, meters a prompt and refuses redirects, cloud models, drift and thinking",
  async () => {
    const seen: string[] = [];
    let failure = "";
    const model = { name: "local:latest", digest: "a".repeat(64), details: { format: "gguf" } };
    const server = createServer(async (req, res) => {
      let data = "";
      for await (const chunk of req) data += chunk;
      seen.push(data);
      if (req.url === "/api/version" && failure === "redirect") {
        res.writeHead(302, { location: "/forbidden" }).end();
        return;
      }
      const responses: Record<string, unknown> = {
        "/api/version": { version: "1.0.0" },
        "/api/tags": { models: [model] },
        "/api/show": {
          details: model.details,
          remote_host: failure === "cloud" ? "example.invalid" : undefined,
          model_info: { "general.architecture": "local", "local.context_length": 8192 },
        },
        "/api/chat":
          req.url === "/api/chat" && !JSON.parse(data).messages.length
            ? {
                model: model.name,
                done: true,
                done_reason: "load",
                message: { role: "assistant", content: "" },
                eval_count: failure === "unexpected-generation" ? 1 : undefined,
              }
            : {
                model: model.name,
                done: true,
                done_reason: "stop",
                message: {
                  role: "assistant",
                  content: "OK",
                  thinking: failure === "thinking" ? "Unexpected reasoning" : undefined,
                },
                prompt_eval_count: 12,
                prompt_eval_cached_count: failure === "counts" ? 20 : 4,
                eval_count: 2,
              },
        "/api/ps": {
          models: [
            {
              ...model,
              context_length: 8192,
              digest: failure === "drift" ? "b".repeat(64) : model.digest,
            },
          ],
        },
      };
      res.end(JSON.stringify(responses[req.url ?? ""]));
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    try {
      const addr = server.address();
      if (!addr || typeof addr === "string") throw Error("Missing local port");
      write("prompt.txt", "Classify.");
      write(
        "agent-lab.cases.json",
        JSON.stringify({
          task: "Sensitive task only visible to the grader",
          trials: 1,
          cases: [
            { id: "x", input: "Which order?\r\nThree", expected: "OK" },
            { id: "y", input: "Do not send", expected: "private", split: "final" },
          ],
        }),
      );
      start({ model: "local" });
      const plan = JSON.parse(read(config));
      plan.settings.port = addr.port;
      write(config, JSON.stringify(plan));
      write(generated + "candidate.txt", "Classify carefully.");
      async function attempt(command = "pair") {
        const child = spawn(
          process.execPath,
          ["--import", tsx, resolve("scripts/lab.ts"), command, "--config", config, "--json"],
          { cwd: root, timeout: 10000, env: fixtureEnv(root, config) },
        );
        let data = "";
        child.stdout.on("data", (chunk) => {
          data += chunk;
        });
        child.stderr.resume();
        await once(child, "close");
        return JSON.parse(data);
      }
      expect(seen).toHaveLength(0);
      expect((await attempt("doctor")).exitCode).toBe(0);
      expect(seen.join(" ")).not.toMatch(/messages/);
      const initial = await attempt();
      expect(initial.result.totals.base).toMatchObject({ verified: 1, calls: 1, tokens: 14 });
      const row = initial.result.pairs[0].candidate;
      expect(row.tools[0].sent).toBe("Which order?\r\nThree");
      expect(row.usage).toMatchObject({ input: 8, cacheRead: 4, output: 2 });
      expect(seen.join(" ")).not.toMatch(/Do not send|private|Sensitive|OK/);
      const requests = seen.filter((row) => row.includes("messages")).map((row) => JSON.parse(row));
      expect(requests).toHaveLength(3);
      expect(requests[0]).toEqual({
        model: model.name,
        messages: [],
        stream: false,
        options: { num_ctx: 8192 },
      });
      expect(requests[1].options.seed).toEqual(requests[2].options.seed);
      for (failure of ["cloud", "redirect", "unexpected-generation", "drift"]) {
        seen.length = 0;
        expect((await attempt()).exitCode).toBe(2);
        expect(seen.join(" ")).not.toMatch(/Which order/);
      }
      for (failure of ["counts", "thinking"]) {
        const outcome = await attempt();
        expect(outcome.result.pairs[0].candidate).toMatchObject({ status: "error", verified: false });
        expect(outcome.result.verdict).toBe("inconclusive");
      }
    } finally {
      server.close();
      server.closeAllConnections();
    }
  },
  60000,
);

it.runIf(supportsGuest)(
  "catches invalid routing labels even when both answers miss the expected category",
  () => {
    const cases = [{ input: "Unknown topic", expected: "Sports" }];
    write("agent.mjs", 'export const run = () => "World";');
    write(
      "agent-lab.cases.json",
      JSON.stringify({ task: "Route", allowedAnswers: ["World"], cases }),
    );
    expect(() => start()).toThrow(/allowedAnswers/);
    write(
      "agent-lab.cases.json",
      JSON.stringify({ task: "Route", allowedAnswers: ["Sports", "World"], cases }),
    );
    expect(start().result.created?.vocabularyChecked).toBe(true);
    write(generated + "candidate.mjs", 'export const run = () => "Environment";');
    const c = cli("pair").result;
    expect(c.pairs[0].base.grade).toMatchObject({
      format: true,
      correct: false,
      unsupported: false,
    });
    expect(c.pairs[0].candidate.grade).toMatchObject({
      format: false,
      correct: false,
      unsupported: true,
    });
    expect(c.verdict).toBe("reject");
  },
  30000,
);

it("warns about a newly added dataset or drift while preserving candidate and original", () => {
  write("agent.mjs", agent);
  start();
  write(generated + "candidate.mjs", "independent candidate");
  const initial = start();
  expect(initial.result.origin).toMatchObject({
    source: "unchanged",
    cases: "absent",
    stale: false,
  });
  write("agent-lab.cases.json", "Sensitive updated dataset");
  const changed = start();
  expect(changed.exitCode).toBe(2);
  expect(changed.text).toMatch(/smoke probe/);
  expect(changed.result.origin).toMatchObject({ source: "unchanged", cases: "added", stale: true });
  expect(JSON.stringify(changed)).not.toContain("Sensitive updated dataset");
  write("agent.mjs", "changed source");
  expect(start().result.origin?.source).toBe("changed");
  rmSync(file("agent.mjs"));
  expect(start().result.origin?.source).toBe("missing");
  expect(read(generated + "candidate.mjs")).toBe("independent candidate");
  expect(read(generated + "base.mjs")).toBe(agent);
});

it("never dereferences setup metadata paths and checks custom files only with explicit entry", () => {
  write("other.mjs", agent);
  write(
    "agent-lab.cases.json",
    JSON.stringify({ task: "Q", cases: [{ input: "x", expected: "X" }] }),
  );
  start({ entry: "other.mjs" });
  expect(start().result.origin?.source).toBe("unchecked");
  const path = generated + "origin.json";
  expect(read(path)).not.toContain("other.mjs");
  write("other.mjs", "changed");
  write("agent-lab.cases.json", "{}");
  expect(start({ entry: "other.mjs" }).result.origin).toMatchObject({
    source: "changed",
    cases: "changed",
  });
  expect(() => start({ entry: "../unsafe.mjs" })).toThrow(/Preserving/);
  write(path, JSON.stringify({ path: "../untrusted.mjs" }));
  expect(() => start()).toThrow(/Invalid setup origin/);
});

it("connects newly supplied examples under a named configuration without overwriting a single file", () => {
  write("agent.mjs", agent);
  start();
  const previous = read(generated + "base.mjs");
  const updated = "export const run = s => s.toUpperCase()";
  write("agent.mjs", updated);
  write(
    "agent-lab.cases.json",
    JSON.stringify({ task: "Uppercase", cases: [{ input: "a", expected: "A" }] }),
  );
  const fresh = start({ name: "labeled-1" });
  expect(fresh.result.config).toBe(".agent-lab/setups/labeled-1/lab.json");
  expect(fresh.result.created?.candidate).toBe(".agent-lab/setups/labeled-1/candidate.mjs");
  expect(fresh.result.next).toContain("--config " + fresh.result.config);
  expect(fresh.result.created?.labeled).toBe(true);
  expect(read(".agent-lab/setups/labeled-1/base.mjs")).toBe(updated);
  expect(read(generated + "base.mjs")).toBe(previous);
  expect(start({ name: "labeled-1" }).result.status).toBe("existing");
  expect(checkOrigin(root, undefined, "labeled-1")?.stale).toBe(false);
  expect(checkOrigin(root)?.stale).toBe(true);
  write("agent.mjs", "changed");
  expect(start({ name: "labeled-1" }).exitCode).toBe(2);
  expect(read(".agent-lab/setups/labeled-1/base.mjs")).toBe(updated);
});

it("checks named setup paths before creating files", () => {
  write("agent.mjs", agent);
  for (const name of ["../oops", "a/b", ".hidden", "name;echo", "", "x".repeat(81)]) {
    expect(() => start({ name })).toThrow(/setup name/);
    expect(() => checkOrigin(root, undefined, name)).toThrow(/setup name/);
  }
  expect(existsSync(file(".agent-lab"))).toBe(false);
  mkdirSync(file(".agent-lab"));
  mkdirSync(file("elsewhere"));
  symlinkSync(file("elsewhere"), file(".agent-lab/setups"));
  expect(() => start({ name: "linked" })).toThrow(/directory/);
  expect(readdirSync(file("elsewhere"))).toEqual([]);
});

it("suggests bundling without requiring resolution, exposing specifiers or blocking setup", () => {
  write("agent.mjs", 'import { run } from "./private-relative.js"; export default run;');
  const output = start();
  expect(output.result.created?.warning).toMatch(/Bundle dependencies/);
  expect(output.result.status).toBe("created");
  expect(JSON.stringify(output)).not.toContain("private-relative");
  write("agent.mjs", 'import fs from "node:fs"; export default s => s;');
  expect(start({ name: "builtin" }).result.created?.warning).toBeNull();
  write("agent.mjs", 'export default async s => (await import("private-package")).run(s);');
  expect(start({ name: "package" }).result.created?.warning).toMatch(/Bundle dependencies/);
});
