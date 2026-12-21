import { fixtureEnv } from "./host.fixture";
import { createHash } from "node:crypto";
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
    { cwd: root, env: fixtureEnv(root, args.includes("--config") ? args[args.indexOf("--config")+1] : undefined), encoding: "utf8", timeout: 15000 },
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
    review: { needsDecision: true, preview: "agent-lab review v2" },
  });
  const approval = ["--continue-from", "v2"];
  expect(iterate(...approval).message).toMatch(/unchanged/);
  write("candidate", "bad");
  const before = history();
  expect(before.review).toMatchObject({ needsDecision: true, preview: "agent-lab review v2" });
  expect(iterate().message).toContain("--continue-from v2");
  expect(iterate("--continue-from", "v1").message).toMatch(/current baseline/i);
  expect(history()).toEqual(before);
  const rejected = cli(1, "iterate", ...approval);
  expect(rejected.review).toBeUndefined();
  expect(rejected.current).toBe("v2");
  expect(rejected.decision.metrics.base.tokens).toBe(100);
  const failed = rejected.decision.evidence.candidate;
  expect(iterate(...confirmation).message).toMatch(/First use iterate/);
  write("candidate", "best");
  expect(iterate().current).toBe("v2");
  expect(iterate(...confirmation).message).toMatch(/fresh/);
  config("new");
  expect(cli(0, "iterate", ...confirmation).current).toBe("v3");
  expect(cli(2, "review", "v2").message).toMatch(/current/i);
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

it("asks before preparing the exact tested change and preserves the failed release check", () => {
  // One trial fails in both arms. The efficiency gain still qualifies for local use.
  write(
    "mock.mjs",
    read("mock.mjs")
      .replace("{source,code,variant}", "{source,code,variant,trial}")
      .replace('code==="bad"', 'source.endsWith("study1") && trial===1'),
  );
  const configArgs = ["--config", "named study.json"];
  write(configArgs[1], read("lab.json"));
  iterate(...configArgs);
  const promoted = cli(0, "iterate", ...configArgs, ...confirmation);
  const { base, candidate } = promoted.decision.evidence;
  rmSync(file(configArgs[1]));
  rmSync(file("mock.mjs"));
  const review = ["review", "v2", ...configArgs, "--require", "echo"];
  const preview = cli(0, ...review);
  expect(preview.needsDecision).toBe(true);
  expect(preview.choices).toMatchObject([
    {
      action: "accept",
      command: "agent-lab review v2 --config 'named study.json' --require echo --out draft",
    },
    { action: "iterate", command: expect.stringContaining("--continue-from v2") },
    { action: "return", command: "agent-lab select v1 --config 'named study.json'" },
  ]);
  expect(preview.release.status).toBe("fail");
  expect(cli(0, ...review, "--require", "absent").release.status).toBe("unknown");
  expect(cli(2, "review", "v2").message).toMatch(/current/i);
  expect(cli(2, "review", "v1", ...configArgs).message).toMatch(/original/i);
  expect(cli(2, "review", "v99", ...configArgs).message).toMatch(/current/i);
  expect(cli(2, ...review, "--target", "base").message).toContain("--out");

  // A developer could already have edited the next candidate. Only sealed bytes belong here.
  write("candidate", "untested");
  cli(0, ...review, "--out", "snapshots");
  expect(read("snapshots/before")).toBe(original);
  expect(read("snapshots/after")).toBe(better);
  expect(existsSync(file("snapshots/change.patch"))).toBe(false);

  const git = (...args: string[]) => {
    const p = spawnSync("git", args, { cwd: root, encoding: "utf8" });
    expect(p.status, p.stderr).toBe(0);
  };
  git("init", "--quiet");
  mkdirSync(file("src"));
  write("src/my task.mjs", original);
  const draft = [...review, "--target", "src/my task.mjs", "--out", "draft"];
  const accepted = cli(0, ...draft);
  expect(accepted.needsDecision).toBe(false);
  expect(accepted.acceptedAt).toBeTruthy();
  const reviewed = cli(0, "history", ...configArgs, "--out", "history.html");
  expect(reviewed.review).toBeUndefined();
  expect(reviewed.versions[1].acceptedAt).toBe(accepted.acceptedAt);
  expect(read("history.html")).toContain("Accepted for review");
  expect(read("history.html")).not.toContain("Choose what happens next");
  expect(cli(0, ...review)).toMatchObject({ needsDecision: false, acceptedAt: accepted.acceptedAt });
  expect(iterate(...configArgs).message).toContain("--continue-from v2");
  expect(accepted.release.status).toBe("fail");
  const notes = read("draft/REVIEW.md");
  expect(notes).toContain(promoted.decision.evidence.comparison);
  expect(notes).toMatch(/fail/i);
  expect(cli(2, ...draft).message).toBeTruthy();
  expect(read("draft/REVIEW.md")).toBe(notes);
  expect(read("src/my task.mjs")).toBe(original);
  git("apply", "--check", "draft/change.patch");
  git("apply", "draft/change.patch");
  expect(read("src/my task.mjs")).toBe(better);
  expect(read("candidate")).toBe("untested");
  expect(cli(1, "gate", base, candidate, "--release", "--require", "echo").status).toBe("fail");
}, 30000);

it("refuses unsafe or stale patch targets and cannot review during a pending iteration", () => {
  iterate();
  cli(0, "iterate", ...confirmation);
  mkdirSync(file(".git"));
  mkdirSync(file("src"));
  write(".git/config", original);
  symlinkSync(file("base"), file("link"));
  symlinkSync(root, file("dir"));
  for (const target of ["candidate", file("base"), ".git/config", "src/../base", "dir/base", "link"]) {
    expect(cli(2, "review", "v2", "--target", target, "--out", "draft").message).toContain(
      "--target",
    );
    expect(existsSync(file("draft"))).toBe(false);
  }
  const ledger = ".agent-lab/history/" + readdirSync(file(".agent-lab/history")).find(n => !n.startsWith("."));
  symlinkSync(file(ledger), file("receipts"));
  expect(cli(2, "review", "v2", "--out", "receipts/draft").message).toContain("history");
  expect(history().versions[1].acceptedAt).toBeUndefined();
  write("candidate", "next");
  const started = iterate("--continue-from", "v2", "--max-tokens", "1");
  expect(started.pending).toBeTruthy();
  expect(cli(2, "review", "v2", "--out", "draft").message).toMatch(/pending/i);
  expect(existsSync(file("draft"))).toBe(false);
  expect(iterate("--resume", started.pending, "--continue-from", "v2").message).toContain(
    "--continue-from",
  );
  expect(iterate("--resume", started.pending, "--max-tokens", "500").pending).toBeNull();
}, 25000);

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
  const dir = ".agent-lab/history/" + readdirSync(file(".agent-lab/history")).find(n => !n.startsWith(".")) + "/";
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
    'code==="bad" || (variant==="candidate" && hasLoss())',
  );
  write("mock.mjs", mock + `\nimport {existsSync} from "node:fs";function hasLoss(){return existsSync("simulate-loss")}`);
  write("simulate-loss", "yes");
  let started;
  try {
    started = iterate("--max-tokens", "150");
  } finally {
    rmSync(file("simulate-loss"));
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
  const plan = JSON.parse(read("lab.json"));
  write("lab.json", JSON.stringify({ ...plan, timeoutMs: 15000 }));
  const child = spawn(
    process.execPath,
    ["--import", tsx, resolve("scripts/lab.ts"), "iterate", "--json"],
    { cwd: root, env: fixtureEnv(root) },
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

it("resumes its own fresh final, reserves unstarted slots and shields the journal from Git", () => {
  const git = (...args: string[]) => {
    const p = spawnSync("git", args, { cwd: root, encoding: "utf8" });
    expect(p.status, p.stderr).toBe(0);
    return p.stdout;
  };
  git("init", "--quiet");
  mkdirSync(file(".agent-lab"));
  write(".agent-lab/.gitignore", "# custom rule\ncache/\n");
  mkdirSync(file(".agent-lab/history"));
  write(".agent-lab/history/.gitignore", "cache/\n");
  iterate();
  write("stop", "");
  const paused = iterate(...confirmation, "--pause-file", "stop");
  const last = history().iterations.at(-1);
  expect(last).toMatchObject({ completed: 0, planned: 8, base: paused.pending });
  const lock = createHash("sha256").update(better).digest("hex");
  write("second.json", JSON.stringify({ ...JSON.parse(read("lab.json")), lock }));
  expect(cli(2, "pair", ...confirmation, "--config", "second.json").message).toMatch(/fresh/);
  expect(cli(0, "iterate", ...confirmation, "--resume", last.candidate).current).toBe("v2");
  expect(read(".agent-lab/.gitignore")).toBe("# custom rule\ncache/\n");
  expect(read(".agent-lab/history/.gitignore")).toBe("cache/\n");
  expect(git("ls-files", "--others", "--exclude-standard", "--", ".agent-lab/history").trim())
    .toBe(".agent-lab/history/.gitignore");
}, 20000);

it("checks competing exposure again before promotion without blocking other collectors", async () => {
  write(
    "mock.mjs",
    read("mock.mjs") + `
      import {existsSync,writeFileSync} from "node:fs";
      export async function preload() {
        if (!existsSync("wait")) return;
        writeFileSync("loading","");
        for (let i=0;i<750 && !existsSync("proceed");i++) await new Promise(r=>setTimeout(r,20));
      }
    `,
  );
  const plan = { ...JSON.parse(read("lab.json")), timeoutMs: 20000 };
  write("case-1", read("case-1") + "\nL0002 note");
  write("checker.mjs", read("checker.mjs").replace("source.slice(6)", "source.slice(6).split(/\\r?\\n/)[0]"));
  write("lab.json", JSON.stringify(plan));
  iterate();
  write("wait", "");
  const child = spawn(
    process.execPath,
    ["--import", tsx, resolve("scripts/lab.ts"), "iterate", ...confirmation, "--json"],
    { cwd: root, env: fixtureEnv(root) },
  );
  let output = "";
  child.stdout.on("data", d => { output += d; });
  const stopped = new Promise(resolve => child.once("close", resolve));
  try {
    for (let i = 0; i < 350 && !existsSync(file("loading")); i++)
      await new Promise(r => setTimeout(r, 20));
    expect(existsSync(file("loading"))).toBe(true);
    rmSync(file("wait"));
    // Change task, group, ID and line endings. The underlying input is still the same.
    write("copy", read("case-1").replaceAll("\n", "\r\n"));
    const row = { ...plan.cases[1], id: "copy", group: "other", split: "dev", source: "copy" };
    write("other.json", JSON.stringify({ ...plan, task: "Other task", cases: [row] }));
    cli(0, "run", "--variant", "base", "--config", "other.json");
  } finally {
    write("proceed", "");
    await stopped;
  }
  expect(await stopped).toBe(2);
  expect(JSON.parse(output).error.message).toMatch(/fresh/);
  const kept = history();
  expect(kept.iterations.at(-1)).toMatchObject({ completed: 8, planned: 8, status: "pending" });
  expect(iterate(...confirmation, "--resume", kept.pending).message).toMatch(/fresh/);
  expect(cli(0, "abandon", kept.pending).current).toBe("v1");
}, 28000);

it("keeps a ledger recoverable when valid individual token counts overflow in aggregate", () => {
  write("mock.mjs", read("mock.mjs").replace("?100:", "?Number.MAX_SAFE_INTEGER:"));
  expect(iterate().message).toMatch(/safe integer precision.*abandon/);
  const { pending, iterations } = history();
  expect(iterations[0]).toMatchObject({
    status: "incomparable", completed: 4, spendUnknown: true,
  });
  expect(iterations[0].spent).toBeUndefined();
  expect(cli(0, "inspect", pending).attempts).toHaveLength(2);
  cli(0, "restore", "v1", "--out", "recovered");
  expect(read("recovered")).toBe(original);
  expect(cli(0, "abandon", pending).current).toBe("v1");
  expect(history().iterations[0].status).toBe("abandoned");
}, 15000);

it("preserves losses on valid slots and rejects altered evidence after a bad host reset", () => {
  write(
    "mock.mjs",
    read("mock.mjs")
      .replace("{source,code,variant}", "{source,code,variant,trial}")
      .replace('code==="bad"', 'existsSync("dirty") && variant==="candidate" && trial===1')
      .replace("return {answer:", `
        const initial = existsSync("dirty") && variant==="candidate" && trial===2 ? "bad" : "ok";
        return {outcome:{before:initial,after:initial,changes:[]},
          callUsage:[{input:n-1,output:1,cacheRead:0,cacheWrite:0,totalTokens:n}],answer:`) +
      '\nimport {existsSync} from "node:fs";',
  );
  write("dirty", "");
  expect(iterate().message).toMatch(/initial host state.*abandon/);
  const { pending, iterations } = history();
  expect(iterations[0]).toMatchObject({ status: "incomparable", observedHarm: true });
  const evidence = ".agent-lab/" + pending + "/attempts/dev0-2.json";
  const saved = read(evidence);
  write(evidence, JSON.stringify({ ...JSON.parse(saved), answer: "changed" }));
  for (const args of [["history"], ["restore", "v1", "--out", "recovered"], ["abandon", pending]])
    expect(cli(2, ...args).message).toBeTruthy();
  expect(existsSync(file("recovered"))).toBe(false);
  write(evidence, saved);
  cli(0, "abandon", pending);
  rmSync(file("dirty"));
  iterate();
  expect(iterate(...confirmation).message).toMatch(/Resolve losses/);
}, 20000);
