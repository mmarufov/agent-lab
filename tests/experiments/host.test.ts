import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, beforeEach, expect, it } from "vitest";
import { classifyHost } from "../../packages/cli/src/trust";
import { adapter, grader } from "../../packages/cli/src/setup";

const tsx = createRequire(import.meta.url).resolve("tsx");
let root: string;
const file = (key: string) => join(root, key);
const write = (key: string, text: string) => writeFileSync(file(key), text);
const config = {
  version: 1, task: "Read the status", measurement: "instrumented",
  base: "first.mjs", candidate: "next.mjs", verifier: "grade.mjs",
  adapter: "adapter.mjs", hostFiles: ["helper.mjs"], hypothesis: "Trim",
  trials: 1, timeoutMs: 3000, cases: [
    { id: "a", group: "a", split: "dev", source: "a.txt", labels: "label.json" },
    { id: "b", group: "b", split: "dev", source: "b.txt", labels: "label.json" },
  ],
};

function cli(status: number, command: string[], digest = "") {
  const p = spawnSync(process.execPath, ["--import", tsx, resolve("scripts/lab.ts"), ...command, "--json"], {
    cwd: root, timeout: 12000, encoding: "utf8",
    env: { PATH: process.env.PATH, AGENT_LAB_TRUST_DIGEST: digest, TEST_SECRET: "private-123" },
  });
  expect(p.status, p.stderr + p.stdout).toBe(status);
  expect(p.stdout + p.stderr).not.toContain("private-123");
  return JSON.parse(p.stdout);
}
const preview = () => cli(0, ["doctor", "--config", "lab.json"]).result;
const run = ["run", "--variant", "base"];
beforeEach(() => {
  const scratch = process.env.RUNNER_TEMP || (existsSync("../.context/tmp") ? resolve("../.context/tmp") : tmpdir());
  root = mkdtempSync(join(scratch, "host-check-"));
  write("lab.json", JSON.stringify(config));
  write("helper.mjs", "// Initial");
  write("adapter.mjs", `
    import {writeFileSync} from 'node:fs';
    writeFileSync("loaded", process.env.TEST_SECRET ?? "clean");
    export function doctor(root, settings = {}){if (settings === null) throw Error('bad settings'); return "local"}
    export function invoke(){throw Error("private-123")}`);
  write("grade.mjs", "throw Error('no grade')");
  write("a.txt", "L0001 A");
  write("b.txt", "L0001 B");
  write("label.json", "{}");
  write("first.mjs", "unused");
  write("next.mjs", "next");
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

it("keeps doctor static, requires approval before invoking host code and invalidates changed inputs", () => {
  const { host, attemptsPerArm } = preview();
  expect(host).toMatchObject({ authorized: false, kind: "custom" });
  expect(host.files).toHaveLength(3);
  expect(attemptsPerArm).toBe(2);
  expect(preview()).toMatchObject({ pairedAttempts: 4, trials: 1, timeoutMs: 3000 });
  expect(cli(2, run).error.message).toContain("AGENT_LAB_TRUST_DIGEST");
  for (const path of ["helper.mjs", "grade.mjs", "adapter.mjs", "lab.json"]) {
    const old = readFileSync(file(path), "utf8");
    write(path, old+"\n");
    expect(cli(2, run, host.digest).error.message).toContain("AGENT_LAB_TRUST_DIGEST");
    write(path, old);
  }
  expect(existsSync(file("loaded"))).toBe(false);
  expect(existsSync(file(".agent-lab"))).toBe(false);
}, 20000);

it("keeps private fields out of schema diagnostics", () => {
  write("lab.json", JSON.stringify({ ...config, "private-123": "unrecognized" }));
  expect(cli(2, ["doctor", "--config", "lab.json"]).error.message).toMatch(/schema/);
});

it("rejects links and input outside the selected folder before reading", () => {
  symlinkSync(file("a.txt"), file("alias"));
  for (const source of ["alias", "../outside"]) {
    write("lab.json", JSON.stringify({...config, cases: [{...config.cases[0],source}]}));
    expect(cli(2, ["doctor","--config","lab.json"]).error.message).toMatch(/linked|outside/);
  }
});

it("checks gate source pins with the same file policy as ordinary runs", () => {
  symlinkSync(file("next.mjs"), file("linked.mjs"));
  write("lab.json", JSON.stringify({ ...config, candidate: "linked.mjs" }));
  const gate = ["gate", "--config", "lab.json", "--candidate", "next.mjs"];
  expect(cli(2, gate).error.message).toMatch(/linked|outside/);
  expect(existsSync(file("loaded"))).toBe(false);
});

it("refuses a linked experiment store before calling an approved adapter", () => {
  mkdirSync(file("other"));
  symlinkSync(file("other"), file(".agent-lab"), "dir");
  expect(cli(2, run, preview().host.digest).error.message).toMatch(/without links/);
  expect(readdirSync(file("other"))).toEqual([]);
  expect(existsSync(file("loaded"))).toBe(false);
});

it("restricts environment and stops after a failed worker instead of replaying the rest", () => {
  const { host } = preview();
  const result = cli(2, run, host.digest);
  expect(readFileSync(file("loaded"), "utf8")).toBe("clean");
  expect(result.result.attempts).toHaveLength(1);
  expect(result.result.attempts[0].status).toBe("error");
}, 15000);

it("terminates a deadline-exceeding adapter and leaves a readable attempt", () => {
  write("adapter.mjs", 'export function doctor(){return "clock"}; export function invoke(){return new Promise(()=>{})}');
  write("lab.json", JSON.stringify({...config, timeoutMs: 900}));
  const result = cli(2, run, preview().host.digest);
  expect(result.result.attempts.map((a: {status:string})=>a.status)).toEqual(["timeout"]);
}, 15000);

it("only recognizes identical generated code with string parameters", () => {
  const source = grader(["a", "b"], ["lookup"]);
  expect(classifyHost(adapter, source)).toBe("offline");
  expect(classifyHost(adapter+" ", source)).toBe("custom");
  expect(classifyHost(adapter, source+" ")).toBe("custom");
  expect(classifyHost(adapter, source.replace('["lookup"]','[1]'))).toBe("custom");
});
