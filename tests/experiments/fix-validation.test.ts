import { fixtureEnv } from "./host.fixture";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { verifyBundle } from "../../packages/runner/src/bundle";

const scratch =
  process.env.RUNNER_TEMP ||
  (existsSync("../.context/tmp") ? resolve("../.context/tmp") : tmpdir());
const tsx = createRequire(import.meta.url).resolve("tsx");
let root: string;
const file = (name: string) => join(root, name);
const write = (name: string, text: string) => writeFileSync(file(name), text);
const read = (name: string) => readFileSync(file(name), "utf8");
const runs = () => readdirSync(file(".agent-lab")).filter((name) => name.startsWith("exp-"));

function cli(status: number, ...args: string[]) {
  const p = spawnSync(
    process.execPath,
    ["--import", tsx, resolve("scripts/lab.ts"), ...args, "--json"],
    { cwd: root, env: fixtureEnv(root), encoding: "utf8", timeout: 20000 },
  );
  expect(p.status, p.stderr + p.stdout).toBe(status);
  const body = JSON.parse(p.stdout);
  expect(body).toMatchObject({ version: 1, command: args[0], exitCode: status });
  return { ...body, log: p.stderr };
}

const fix = ["verify-fix", "dev", "--case", "target", "--require", "echo"];
const config = ["--config", "lab.json"];
const plan = ["--plan", ...config];
const budget = ["--max-attempts", "8"];
const live = ["--run", ...config, ...budget];
const bundle = ["--bundle", "validation"];
const cases = ["target", "control", "fresh-a", "fresh-b"].map((id, i) => ({
  id,
  group: id,
  split: i < 2 ? "dev" : "final",
  source: id,
  labels: "label.json",
}));
const study = {
  version: 1,
  task: "Echo source",
  measurement: "provider",
  adapter: "mock.mjs",
  base: "base",
  candidate: "candidate",
  verifier: "check.mjs",
  hypothesis: "Fix echo",
  timeoutMs: 5000,
  trials: 2,
  cases,
};

beforeEach(() => {
  root = mkdtempSync(join(scratch, "fix-validation-"));
  write("base", "before\r\n");
  write("candidate", "after\n");
  for (const c of cases) write(c.source, "L0001 " + c.id);
  write("label.json", "{}");
  write("lab.json", JSON.stringify(study));

  // Synthetic recorder for the live CLI path. Keep timing well away from the 10% boundary.
  write(
    "mock.mjs",
    `
    import {appendFileSync, existsSync} from "node:fs";
    import {setTimeout as wait} from "node:timers/promises";
    appendFileSync("imports","loaded\\n");
    export function doctor(){return "synthetic-test-recorder"}
    export function preload(){
      appendFileSync("activity","preload\\n");
      if (existsSync("stop")) throw Error("simulated interruption");
    }
    export async function invoke({source,code,variant,trial}) {
      appendFileSync("activity",variant+" "+source+" "+trial+"\\n");
      const original = code.startsWith("before");
      await wait(original ? 120 : 5);
      const wrong = original ? source==="L0001 target" : source==="L0001 regression" && trial===1;
      return {answer:wrong?"wrong":source,calls:1,
        usage:{input:99,output:1,cacheRead:0,cacheWrite:0,totalTokens:100},
        events:["context file","assistant stop","settled"],
        tools:[{id:"file",name:"attachment",args:{file:"source"},sent:source,result:source,error:false}]};
    }`,
  );
  write(
    "check.mjs",
    `
    import {readFileSync} from "node:fs";
    const {source,answer}=JSON.parse(readFileSync(0,"utf8"));
    console.log(JSON.stringify({correct:answer===source,citations:true,format:true,unsupported:false,abstained:false,
      checks:[{name:"echo",pass:answer===source,detail:"test"}],refs:[{line:1,quote:source.slice(6),toolId:"file"}]}));`,
  );
  expect(cli(2, "iterate", "--bundle", "dev").result.bundle).toBe("dev");
  rmSync(file("activity"));
  rmSync(file("imports"));
}, 25000);
afterEach(() => rmSync(root, { recursive: true, force: true }));

it("plans both arms from config metadata and sealed dev evidence with no project files", () => {
  const dev = verifyBundle(file("dev"));
  for (const name of readdirSync(root))
    if (!["dev", "lab.json"].includes(name)) rmSync(file(name), { recursive: true });
  write("lab.json", JSON.stringify({ ...study, trials: 3 }));
  const { result, log } = cli(0, ...fix, ...plan);
  const { base, candidate } = dev.totals;
  expect(result).toMatchObject({
    action: "plan",
    needsDecision: true,
    development: dev.id,
    candidateHash: dev.candidate.manifest.sourceHash,
    cases: 2,
    groups: 2,
    trials: 3,
    attempts: 12,
    estimate: {
      tokens: 1200,
      elapsedMs: Math.ceil(1.5 * (base.elapsedMs + candidate.elapsedMs)),
    },
  });
  expect(log).toBe("");
  expect(readdirSync(root).sort()).toEqual(["dev", "lab.json"]);
}, 15000);

it("rejects incompatible plan options, a changed task and oversized workloads without importing code", () => {
  const initial = runs();
  for (const args of [
    ["--plan"],
    [...plan, "--run", ...bundle, ...budget],
    [...plan, "--validation", "dev"],
    [...plan, "--out", "fix.md"],
    [...plan, "--draft", "draft"],
    [...plan, ...bundle],
    [...plan, ...budget],
    [...plan, "--max-tokens", "150"],
  ]) {
    expect(cli(2, ...fix, ...args).error.message).toMatch(/usage/i);
  }
  write("lab.json", JSON.stringify({ ...study, task: "Another task" }));
  expect(cli(2, ...fix, ...plan).error.message).toMatch(/task/i);
  const oversized = Array.from({ length: 101 }, (_, i) => ({
    ...cases[2],
    id: "id-" + i,
    group: "group-" + i,
    source: "source-" + i,
  }));
  write("lab.json", JSON.stringify({ ...study, trials: 100, cases: oversized }));
  expect(cli(2, ...fix, ...plan).error.message).toMatch(/10,?000/);
  expect(runs()).toEqual(initial);
  for (const name of ["imports", "activity", "fix.md", "draft", "validation"])
    expect(existsSync(file(name))).toBe(false);
}, 30000);

it("requires explicit validation, a proven repair, unused outputs and a full two-arm budget", () => {
  const initial = runs();
  expect(cli(0, ...fix).result.validation).toBeUndefined();
  for (const args of [
    [...config, ...budget, ...bundle],
    ["--run", ...budget, ...bundle],
    ["--run", ...config, ...bundle],
    live,
    [...live, ...bundle, "--validation", "dev"],
  ]) {
    expect(cli(2, ...fix, ...args).error.message).toMatch(/usage/i);
  }
  const run = ["--run", ...config, ...bundle, "--max-attempts"];
  expect(cli(2, ...fix, ...run, "8x").error.message).toMatch(/positive/);
  expect(cli(2, ...fix, ...run, "7").error.message).toMatch(/8 attempts/);
  expect(cli(2, ...fix, ...live, ...bundle, "--max-tokens", "0").error.message).toMatch(/positive/);
  expect(cli(2, ...fix, ...live, "--bundle", "dev").error.message).toMatch(/existing/i);
  symlinkSync(root, file("alias"), "dir");
  for (const out of ["validation", "alias/validation"]) {
    expect(cli(2, ...fix, ...live, ...bundle, "--out", out).error.message).toMatch(/separate/i);
  }
  const recorded = join(".agent-lab", initial[0], "attempts", "summary.md");
  expect(cli(2, ...fix, "--out", recorded).error.message).toMatch(/recorded runs/i);
  expect(existsSync(file(recorded))).toBe(false);
  const control = ["verify-fix", "dev", "--case", "control"];
  expect(cli(2, ...control, ...live, ...bundle).error.message).toMatch(/development repair/i);
  expect(cli(2, ...fix, "--require", "missing", ...live, ...bundle).error.message).toMatch(
    /repair/i,
  );
  expect(runs()).toEqual(initial);
  expect(existsSync(file("activity"))).toBe(false);
  expect(existsSync(file("validation"))).toBe(false);
}, 30000);

it("blocks changed adapters and groups shared with unrelated splits before importing the adapter", () => {
  const initial = runs();
  const adapter = read("mock.mjs");
  write("mock.mjs", adapter + "\n");
  expect(cli(2, ...fix, ...live, ...bundle).error.message).toMatch(/adapter/i);
  write("mock.mjs", adapter);
  const probe = { ...cases[2], id: "probe", source: "probe", split: "probe", group: "FRESH-A" };
  write("probe", "L0001 independent probe");
  write("lab.json", JSON.stringify({ ...study, cases: [...cases, probe] }));
  for (const args of [plan, [...live, ...bundle]]) {
    expect(cli(2, ...fix, ...args).error.message).toMatch(/group/i);
  }
  expect(runs()).toEqual(initial);
  for (const name of ["imports", "activity", "validation"])
    expect(existsSync(file(name))).toBe(false);
}, 20000);

it("resumes a failed preload with the original pair and unchanged final inputs only", () => {
  write("stop", "");
  const args = [...fix, ...live, ...bundle];
  const stopped = cli(2, ...args);
  expect(stopped.error.message).toMatch(/failed during preload/);
  expect(stopped.error.message).not.toContain("simulated interruption");
  const id = stopped.error.message.match(/--resume (exp-[a-f0-9-]+)/)?.[1];
  expect(id).toBeTruthy();
  const pending = runs();
  expect(pending).toHaveLength(4);
  rmSync(file("stop"));
  const original = read("fresh-a");
  write("fresh-a", original + " updated");
  const resume = [...args, "--resume", id];
  expect(cli(2, ...resume).error.message).toMatch(/frozen inputs/i);
  expect(read("activity")).toBe("preload\n");
  expect(existsSync(file("validation"))).toBe(false);
  write("fresh-a", original);
  expect(cli(0, ...resume).result.status).toBe("pass");
  expect(verifyBundle(file("validation")).base.manifest.id).toBe(id);
  expect(runs()).toEqual(pending);
}, 30000);

it("charges both arms before pausing, then resumes only the six unstarted attempts", () => {
  const args = [...fix, ...live, ...bundle, "--out", "fix.md", "--max-tokens"];
  const attempts = () =>
    read("activity")
      .trim()
      .split("\n")
      .filter((line) => line !== "preload");
  const paused = cli(2, ...args, "150").result;
  expect(paused).toMatchObject({
    status: "paused",
    resume: expect.stringMatching(/^exp-[a-f0-9-]+$/),
    needsDecision: true,
    completed: 2,
    planned: 8,
    maxTokens: 150,
    spent: 200,
  });
  const started = attempts();
  expect(started).toHaveLength(2);
  expect(cli(2, ...fix, ...live, ...bundle, "--resume", paused.resume).error.message).toMatch(/max-tokens/);
  expect(cli(2, "verify-fix", "dev", "--case", "target", ...live, ...bundle,
    "--resume", paused.resume, "--max-tokens", "800").error.message).toMatch(/original development/);
  expect(cli(2, ...args, "150", "--resume", paused.resume).result).toEqual(paused);
  expect(attempts()).toEqual(started);
  expect(existsSync(file("validation"))).toBe(false);
  expect(existsSync(file("fix.md"))).toBe(false);

  const resumed = cli(0, ...args, "800", "--resume", paused.resume).result;
  const complete = attempts();
  expect(complete.slice(0, 2)).toEqual(started);
  expect(complete).toHaveLength(8);
  expect(new Set(complete).size).toBe(8);
  expect(runs()).toHaveLength(4);
  const final = verifyBundle(file("validation"));
  expect(final.base.manifest.id).toBe(paused.resume);
  expect(final.base.attempts).toHaveLength(4);
  expect(final.candidate.attempts).toHaveLength(4);
  expect(resumed).toMatchObject({
    status: "pass",
    validation: {
      comparison: final.id,
      totals: { base: { tokens: 400 }, candidate: { tokens: 400 } },
    },
  });
  expect(read("fix.md")).toContain(final.id);
}, 30000);

it("rejects drift and development overlap before preloading or creating any validation runs", () => {
  const initial = runs();
  const refused = () => cli(2, ...fix, ...live, ...bundle).error.message;
  for (const name of ["base", "candidate", "check.mjs"]) {
    const original = read(name);
    write(name, original + "\n");
    expect(refused()).toMatch(/lock|same baseline/i);
    write(name, original);
  }
  write("lab.json", JSON.stringify({ ...study, settings: { temperature: 1 } }));
  expect(refused()).toMatch(/settings/);
  // Omit dev cases from the new config to exercise the sealed bundle comparison.
  const [a, b] = cases.slice(2);
  for (const field of ["id", "group", "source"] as const) {
    write("lab.json", JSON.stringify({ ...study, cases: [{ ...a, [field]: cases[0][field] }, b] }));
    expect(refused()).toMatch(/separate/);
  }
  expect(runs()).toEqual(initial);
  expect(existsSync(file("activity"))).toBe(false);
  expect(existsSync(file("validation"))).toBe(false);
}, 30000);

it("validates imported evidence in a fresh project without a local journal", () => {
  rmSync(file(".agent-lab"), { recursive: true });
  expect(cli(0, ...fix, ...live, ...bundle).result.status).toBe("pass");
  expect(runs()).toHaveLength(2);
  expect(read(".agent-lab/.gitignore")).toBe("*\n");
}, 25000);

it.each([false, true])(
  "records one locked pair and replays it offline (regression: %s)",
  (regression) => {
    if (regression) write("fresh-a", "L0001 regression");
    const code = regression ? 1 : 0;
    const dev = verifyBundle(file("dev"));
    const { result, log } = cli(code, ...fix, ...live, ...bundle, "--jsonl", "--out", "fix.md");
    const final = verifyBundle(file("validation"));
    const { base, candidate } = final;
    expect(base.manifest.series).toEqual({
      base: base.manifest.id,
      candidate: candidate.manifest.id,
      lock: dev.candidate.manifest.sourceHash,
    });
    expect(base.manifest.sourceHash).toBe(dev.base.manifest.sourceHash);
    expect(base.manifest.verifier).toBe(dev.base.manifest.verifier);
    expect(result).toMatchObject({
      status: regression ? "fail" : "pass",
      needsDecision: !regression,
      targetPasses: { baseline: 0, candidate: 2, trials: 2 },
      development: { comparison: dev.id, split: "dev" },
      validation: {
        comparison: final.id,
        split: "final",
        expected: 4,
        groups: 2,
        trials: 2,
        budget: "pass",
        failures: { added: code, unknown: 0 },
      },
      bundle: "validation",
      out: "fix.md",
    });
    expect(read("fix.md")).toContain(final.id);
    const events = log
      .trim()
      .split("\n")
      .map((line: string) => JSON.parse(line));
    for (const { manifest } of [base, candidate]) {
      const messages = events
        .filter((e: { run: string }) => e.run === manifest.id)
        .map((e: { message: string }) => e.message);
      expect(messages).toContain(manifest.variant + " final");
      for (const id of ["fresh-a", "fresh-b"])
        for (const trial of [1, 2]) expect(messages).toContain(id + " #" + trial + " complete");
    }
    const activity = read("activity");
    expect(activity.trim().split("\n")).toHaveLength(9); // One preload plus eight attempts.
    expect(cli(2, ...fix, ...live, "--bundle", "repeat").error.message).toMatch(/fresh/);
    expect(read("activity")).toBe(activity);
    expect(runs()).toHaveLength(4);
    expect(existsSync(file("repeat"))).toBe(false);
    expect(cli(0, "history").result.current).toBe("v1");

    for (const name of readdirSync(root))
      if (!["dev", "validation"].includes(name)) rmSync(file(name), { recursive: true });
    const replay = cli(code, ...fix, "--validation", "validation");
    expect({ ...replay.result, bundle: "validation", out: "fix.md" }).toEqual(result);
    expect(replay.log).toBe("");
    expect(existsSync(file(".agent-lab"))).toBe(false);
  },
  30000,
);
