import { execFile } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { claimDirectory } from "../../packages/runner/src/writer";

const scratch = process.env.RUNNER_TEMP ||
  (existsSync("../.context/tmp") ? resolve("../.context/tmp") : tmpdir());
const tsx = createRequire(import.meta.url).resolve("tsx");
const config = ".agent-lab/setup/lab.json";
const candidate = ["--candidate", "fix.txt", "--hypothesis", "Clarify label"];
let root: string, digest: string, server: ReturnType<typeof createServer>;
let starts: string[];
let loads: number, requests: number;
let fault: boolean;
const file = (name: string) => join(root, name);

async function cli(status: number, ...args: string[]) {
  const output = await new Promise<string>((accept, reject) => {
    execFile(process.execPath, ["--import", tsx, resolve("scripts/lab.ts"), ...args, "--json"], {
      cwd: root,
      env: { PATH: process.env.PATH, HOME: root, TMPDIR: root, AGENT_LAB_TRUST_DIGEST: digest },
      timeout: 20_000,
    }, (err, stdout, stderr) => {
      if ((err?.code ?? 0) !== status) reject(new Error(stderr + stdout));
      else accept(stdout);
    });
  });
  const body = JSON.parse(output);
  expect(body.exitCode).toBe(status);
  return body.result ?? body.error;
}

const options = () => {
  const address = server.address();
  if (!address || typeof address === "string") throw Error("Expected loopback address");
  return ["--entry", "prompt.txt", "--model", "local", "--port", String(address.port)];
};
const approve = async () => {
  const preview = await cli(0, "doctor", "--config", config);
  expect(preview.host.kind).toBe("loopback");
  digest = preview.host.digest;
};

beforeEach(async () => {
  root = mkdtempSync(join(scratch, "limits-"));
  digest = "";
  starts = [];
  loads = requests = 0;
  fault = false;
  writeFileSync(file("prompt.txt"), "Classify");
  writeFileSync(file("fix.txt"), "Classify in uppercase");
  writeFileSync(file("agent-lab.cases.json"), JSON.stringify({
    task: "Route",
    trials: 2,
    cases: [
      { input: "first", expected: "YES" },
      { input: "second", expected: "YES" },
      { input: "reserved", expected: "YES", split: "final" },
    ],
  }));
  // No model or credentials. The loopback protocol double settles ten tokens
  // per invocation, with a distinct empty preload outside the usage budget.
  const model = { name: "local", digest: "e".repeat(64), details: { format: "gguf" }, context_length: 8192 };
  server = createServer(async (req, res) => {
    requests++;
    let data = "";
    for await (const part of req) data += part;
    const { messages } = data ? JSON.parse(data) : {};
    if (req.url === "/api/chat") {
      if (messages.length) {
        starts.push(messages[0].content);
        if (fault) { res.writeHead(429).end(); return; }
      } else loads++;
    }
    const replies: Record<string, unknown> = {
      "/api/version": { version: "1.0.0" },
      "/api/tags": { models: [model] },
      "/api/ps": { models: [model] },
      "/api/show": {
        details: model.details,
        model_info: { "general.architecture": "local", "local.context_length": 8192 },
      },
      "/api/chat": messages?.length
        ? { model: model.name, done: true, done_reason: "stop", eval_count: 1, prompt_eval_count: 9,
            message: { role: "assistant", content: "YES" } }
        : { model: model.name, done: true, done_reason: "load", message: { content: "" } },
    };
    res.end(JSON.stringify(replies[req.url ?? ""]));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
});
afterEach(() => {
  server.close();
  rmSync(root, { recursive: true, force: true });
});

it("checks the selected split, repeats and arms before setup writes or model contact", async () => {
  expect((await cli(2, "start", ...options(), ...candidate, "--skills", "--max-attempts", "7")).message)
    .toMatch(/8 attempts/);
  expect(existsSync(file(".agent-lab"))).toBe(false);
  expect(existsSync(file(".agents"))).toBe(false);
  await cli(0, "setup", ...options(), ...candidate);
  await approve();
  for (const args of [
    ["pair"], ["gate", "--config", config, "--candidate", "fix.txt"], ["iterate"]
  ]) {
    expect((await cli(2, ...args, "--max-attempts", "7")).message).toMatch(/8 attempts/);
  }
  expect((await cli(2, "run", "--variant", "base", "--max-attempts", "3")).message).toMatch(/4 attempts/);
  expect((await cli(2, "pair", "--max-tokens", "9007199254740992")).message).toMatch(/positive integer/);
  expect((await cli(2, "gate", "evidence", "--max-attempts", "8")).message).toMatch(/Usage/);
  expect(requests).toBe(0);
}, 20_000);

it("refuses a token allowance for an offline function before creating a snapshot", async () => {
  writeFileSync(file("agent.mjs"), 'export default () => "YES"');
  const failed = await cli(2, "start", "--entry", "agent.mjs", "--max-tokens", "10");
  expect(failed.message).toMatch(/provider recorder/);
  expect(existsSync(file(".agent-lab"))).toBe(false);
});

it("charges a started baseline against the full allowance on a raw resume", async () => {
  const baseline = await cli(2, "start", ...options(), "--max-attempts", "4", "--max-tokens", "15");
  expect(baseline.budget).toEqual({ maxTokens: 15, spent: 20, reached: true });
  expect(baseline.next).toContain("--max-tokens APPROVED_TOTAL");
  expect(baseline.baseline).toMatchObject({ recorded: 2, expected: 4, incomplete: true });
  await approve();
  const resume = ["run", "--variant", "base", "--resume", baseline.baseline.run];
  const previous = requests;
  expect((await cli(2, ...resume)).message).toMatch(/max-tokens/);
  expect(requests).toBe(previous);
  expect((await cli(2, ...resume, "--max-tokens", "20")).attempts).toHaveLength(2);
  expect(loads).toBe(1);
  expect((await cli(0, ...resume, "--max-tokens", "40")).attempts).toHaveLength(4);
  expect(starts).toHaveLength(4);
}, 20_000);

it("prevents concurrent resumes, even from the other arm, and charges the whole pair", async () => {
  await cli(0, "setup", ...options(), ...candidate);
  await approve();
  const pair = await cli(2, "pair", "--max-tokens", "15");
  const base = pair.base.manifest.id, alternate = pair.candidate.manifest.id;
  const release = claimDirectory(file(".agent-lab/" + base), "Run");
  try {
    expect((await cli(2, "pair", "--resume", alternate, "--max-tokens", "80")).message).toMatch(/active/);
  } finally { release(); }
  const gate = ["gate", "--config", config, "--candidate", "fix.txt", "--require", "answer"];
  expect((await cli(2, ...gate, "--resume", alternate)).message).toMatch(/max-tokens/);
  const paused = await cli(2, ...gate, "--resume", alternate, "--max-tokens", "20");
  expect(paused).toMatchObject({ status: "unknown", resume: base, budget: { spent: 20, reached: true } });
  expect(loads).toBe(1);
  const done = await cli(0, ...gate, "--resume", base, "--max-tokens", "80");
  expect(done).toMatchObject({ status: "pass", budget: { spent: 80 } });
  expect(starts).toHaveLength(8);
  expect(new Set(starts).size).toBe(2);
}, 20_000);

it("never retries unmetered provider work, even when resuming with a higher allowance", async () => {
  fault = true;
  const run = await cli(2, "start", ...options(), ...candidate, "--max-tokens", "20");
  expect(run.budget).toEqual({ maxTokens: 20, spent: null, reached: true });
  expect(run.pending).toBeTruthy();
  await approve();
  const paused = await cli(2, "iterate", "--resume", run.pending, "--max-tokens", "500");
  expect(paused.budget).toEqual({ maxTokens: 500, spent: null, reached: true });
  expect(starts).toHaveLength(1);
  expect(loads).toBe(1);
}, 20_000);
