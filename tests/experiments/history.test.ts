import { spawn, spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";

const scratch =
  process.env.RUNNER_TEMP ||
  (existsSync("../.context/tmp") ? resolve("../.context/tmp") : tmpdir());
const tsx = createRequire(import.meta.url).resolve("tsx");
let root: string;
const file = (s: string) => join(root, s);
const write = (s: string, text: string) => writeFileSync(file(s), text);
const read = (s: string) => readFileSync(file(s), "utf8");
function cli(status: number, ...args: string[]) {
  const p = spawnSync(
    process.execPath,
    ["--import", tsx, resolve("scripts/lab.ts"), ...args, "--json"],
    { cwd: root, encoding: "utf8", timeout: 15000 },
  );
  expect(p.status, p.stderr + p.stdout).toBe(status);
  const body = JSON.parse(p.stdout);
  expect(body.exitCode).toBe(status);
  return body.result ?? body.error;
}
const iterate = (...args: string[]) => cli(2, "iterate", ...args);
const history = () => cli(0, "history");
const confirmation = ["--split", "final"];
const original = "original\r\nline two";
const better = "smaller\n";
function config(group = "study") {
  const cases = ["dev", "final", "final"].map((split, i) => {
    const source = "case-" + i;
    const id = (i === 0 ? "dev" : group) + i;
    write(source, "L0001 " + id);
    return { id, group: id, split, source, labels: "label.json" };
  });
  write(
    "lab.json",
    JSON.stringify({
      version: 1,
      task: "Echo source",
      measurement: "provider",
      adapter: "mock.mjs",
      base: "base",
      candidate: "candidate",
      verifier: "checker.mjs",
      hypothesis: "test simulation",
      timeoutMs: 1000,
      trials: 2,
      cases,
    }),
  );
}

beforeEach(() => {
  root = mkdtempSync(join(scratch, "iteration-"));
  write("base", original);
  write("candidate", better);
  write("label.json", "{}");
  // Synthetic trusted adapter tests the state machine, never a model benchmark.
  write(
    "mock.mjs",
    `
    export function doctor(){return "synthetic-test-recorder"}
    export async function invoke({source,code,variant}) {
      await new Promise(r => setTimeout(r, variant === "base" ? 35 : 3));
      const n=code.includes("original")?100:code.includes("smaller")?50:20;
      return {answer:code==="bad"?"wrong":source,calls:1,
        usage:{input:n-1,output:1,cacheRead:0,cacheWrite:0,totalTokens:n},
        events:["context file","assistant stop","settled"],
        tools:[{id:"file",name:"attachment",args:{file:"source"},sent:source,result:source,error:false}]};
    }`,
  );
  write(
    "checker.mjs",
    `
    import{readFileSync}from"node:fs";
    const {source,answer}=JSON.parse(readFileSync(0,"utf8"));
    console.log(JSON.stringify({correct:answer===source,citations:true,format:true,unsupported:false,abstained:false,
       checks:[{name:"echo",pass:answer===source,detail:"test"}],refs:[{line:1,quote:source.slice(6),toolId:"file"}]}));`,
  );
  config();
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

it("keeps the tested entry, advances twice on fresh data, and restores exact bytes", () => {
  expect(history().current).toBeNull();
  expect(iterate(...confirmation).message).toMatch(/First use iterate/);
  const dev = iterate();
  expect(dev.previous).toBe("v1");
  write("candidate", "changed");
  expect(iterate(...confirmation).message).toMatch(/lock/);
  write("candidate", better);
  expect(cli(0, "iterate", ...confirmation)).toMatchObject({
    previous: "v1",
    current: "v2",
    decision: { action: "promote" },
  });
  expect(iterate().message).toMatch(/unchanged/);
  write("candidate", "bad");
  const rejected = cli(1, "iterate");
  expect(rejected.current).toBe("v2");
  expect(rejected.decision.metrics.base.tokens).toBe(100);
  const failed = rejected.decision.evidence.candidate;
  expect(iterate(...confirmation).message).toMatch(/First use iterate/);
  write("candidate", "best");
  expect(iterate().current).toBe("v2");
  expect(iterate(...confirmation).message).toMatch(/fresh/);
  config("new");
  expect(cli(0, "iterate", ...confirmation).current).toBe("v3");
  expect(history().versions.map((v: { parent: string | null }) => v.parent)).toEqual([
    null,
    "v1",
    "v2",
  ]);
  expect(cli(0, "select", "v1", "--reason", "  New constraint  ")).toMatchObject({
    previous: "v3",
    current: "v1",
  });
  expect(history()).toMatchObject({
    current: "v1",
    selections: [{ reason: "New constraint", previous: "v3" }],
  });
  expect(read("base")).toBe(original);
  expect(read("candidate")).toBe("best");
  for (const [name, value] of [
    ["v1", original],
    ["v2", better],
    ["v3", "best"],
    [failed, "bad"],
  ]) {
    cli(0, "restore", name, "--out", name);
    expect(read(name)).toBe(value);
  }
  expect(cli(2, "restore", "v2", "--out", "base").message).toMatch(/exist/i);
  expect(cli(2, "select", failed).message).toMatch(/saved version/);
}, 30000);

it("resumes within a token budget, records every decision and checks receipts", () => {
  expect(iterate("--max-attempts", "3").message).toMatch(/4 attempts/);
  expect(iterate("--max-attempts", "9x").message).toMatch(/integer/);
  expect(iterate("--max-tokens", "0").message).toMatch(/positive/);
  const started = iterate("--max-tokens", "1");
  for (const id of [started.pending, started.decision.evidence.candidate])
    expect(cli(2, "pair", "--resume", id).message).toMatch(/iterate/);
  const again = iterate("--resume", started.pending);
  expect(again.pending).toBe(started.pending);
  expect(history().iterations[0].completed).toBe(1);
  expect(iterate().message).toMatch(/Pending/);
  expect(iterate("--resume", started.pending, "--max-tokens", "999").pending).toBeNull();
  expect(history().iterations).toHaveLength(1);
  write("stop", "");
  const pending = iterate("--pause-file", "stop");
  cli(0, "abandon", pending.pending);
  expect(history().iterations[1].status).toBe("abandoned");
  const dir = ".agent-lab/history/" + readdirSync(file(".agent-lab/history"))[0] + "/";
  write(
    dir + "000000001.json",
    read(dir + "000000001.json").replace('"op":"start"', '"op":"start","tampered":true'),
  );
  expect(cli(2, "history").message).toBeTruthy();
}, 20000);

it("rejects changed verifier, original, and earlier final groups seen outside the journal", () => {
  iterate();
  write("base", "untracked");
  expect(iterate().message).toMatch(/baseline changed/);
  write("base", original);
  write("label.json", '{"expected":"changed"}');
  expect(iterate().message).toMatch(/development case/);
  write("label.json", "{}");
  const grader = read("checker.mjs");
  write("checker.mjs", grader + "\n");
  expect(iterate(...confirmation).message).toMatch(/Scoring/);
  write("checker.mjs", grader);
  const other = JSON.parse(read("lab.json"));
  other.cases.forEach((c: { split: string }) => {
    c.split = "dev";
  });
  write("alternate.json", JSON.stringify(other));
  cli(0, "run", "--variant", "base", "--config", "alternate.json");
  expect(iterate(...confirmation).message).toMatch(/fresh/);
}, 15000);

it("a stopped study cannot bury known harm, and underpowered final attempts are never launched", () => {
  const mock = read("mock.mjs").replace(
    'code==="bad"',
    'code==="bad" || (variant==="candidate" && process.env.SIMULATE_LOSS==="yes")',
  );
  write("mock.mjs", mock);
  process.env.SIMULATE_LOSS = "yes";
  let started;
  try {
    started = iterate("--max-tokens", "150");
  } finally {
    delete process.env.SIMULATE_LOSS;
  }
  expect(started.decision.metrics.losses).toBe(1);
  cli(0, "abandon", started.pending);
  expect(history().iterations[0].observedHarm).toBe(true);
  iterate();
  expect(iterate(...confirmation).message).toMatch(/Resolve losses/);
  write("candidate", "new study");
  iterate();
  const cfg = JSON.parse(read("lab.json"));
  cfg.trials = 1;
  write("lab.json", JSON.stringify(cfg));
  expect(iterate(...confirmation).message).toMatch(/two trials/);
  cfg.trials = 2;
  cfg.cases[2].group = cfg.cases[1].group;
  write("lab.json", JSON.stringify(cfg));
  expect(iterate(...confirmation).message).toMatch(/two independent groups/);
  expect(history().iterations).toHaveLength(3);
}, 20000);

it("accounts for startup separately and blocks incomplete measurement", () => {
  write(
    "mock.mjs",
    read("mock.mjs").replace(
      "const n=code",
      'const n=variant==="candidate" && source.endsWith("dev0") && code==="smaller\\n"?0:code',
    ) + "\nexport async function preload(){await new Promise(r=>setTimeout(r,20))}",
  );
  const first = iterate("--max-tokens", "1");
  expect(first.preloadMs).toBeGreaterThan(0);
  expect(first.budget).toMatchObject({ spent: null, reached: true });
  expect(history().iterations[0].spendUnknown).toBe(true);
  expect(history().iterations[0].completed).toBe(1);
  expect(iterate("--resume", first.pending).preloadMs).toBeNull();
  cli(0, "abandon", first.pending);
  const full = iterate();
  expect(full.decision.evidence.measured).toBe(false);
  expect(iterate(...confirmation).message).toMatch(/missing measurements/);
}, 15000);

it("preserves legal replacement characters and rejects malformed UTF-8 before publication", () => {
  writeFileSync(file("candidate"), Buffer.from([0xc0, 0x80]));
  expect(iterate().message).toMatch(/UTF-8/);
  expect(history().iterations).toHaveLength(0);
  write("candidate", "\ufffd");
  write(
    "mock.mjs",
    read("mock.mjs").replace("answer:code===", 'answer:code==="\ufffd"?"\ufffd":code==='),
  );
  const output = cli(1, "iterate");
  expect(history().iterations[0].status).toBe("reject");
  cli(0, "restore", output.decision.evidence.candidate, "--out", "preserved");
  expect(read("preserved")).toBe("\ufffd");
}, 10000);

it("keeps malformed adapter submissions as readable collection errors", () => {
  const cfg = JSON.parse(read("lab.json"));
  cfg.measurement = "instrumented";
  write("lab.json", JSON.stringify(cfg));
  write(
    "mock.mjs",
    read("mock.mjs").replace("return {answer:", 'return {providerAnswer:"invalid",answer:'),
  );
  const result = iterate();
  expect(result.decision.evidence.complete).toBe(false);
  expect(history().iterations[0].status).toBe("hold");
  cli(0, "restore", "v1", "--out", "preserved");
  expect(read("preserved")).toBe(original);
}, 10000);

it("does not abandon or resume a live collector, even during preload", async () => {
  write(
    "mock.mjs",
    read("mock.mjs") +
      `
    import {existsSync,writeFileSync} from "node:fs";
    export async function preload() {
      writeFileSync("loading","");
      for (let i=0;i<500 && !existsSync("proceed");i++) await new Promise(r=>setTimeout(r,20));
    }
  `,
  );
  const child = spawn(
    process.execPath,
    ["--import", tsx, resolve("scripts/lab.ts"), "iterate", "--json"],
    { cwd: root },
  );
  const stopped = new Promise((resolve) => child.once("exit", resolve));
  try {
    for (let i = 0; i < 200 && !existsSync(file("loading")); i++)
      await new Promise((r) => setTimeout(r, 20));
    expect(existsSync(file("loading"))).toBe(true);
    const { pending } = history();
    expect(cli(2, "abandon", pending).message).toMatch(/active in process/);
    expect(iterate("--resume", pending).message).toMatch(/active in process/);
  } finally {
    write("proceed", "");
    await stopped;
  }
  expect(history().iterations[0].completed).toBe(4);
}, 18000);
