import { fixtureEnv } from "./host.fixture";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, test } from "vitest";
import {
  attemptSchema,
  type Attempt,
  type Run,
  type Usage,
} from "../../packages/contracts/src/experiment";
import { renderReport } from "../../packages/report/src";
import { hash, identity, processTrace, seal } from "../../packages/runner/src/trace";
import { compareRuns } from "../../packages/runner/src/compare";
import { decide } from "../../packages/runner/src/decision";
import { verifyRecords } from "../../packages/runner/src/bundle";
import { diagnose } from "../../packages/runner/src/diagnose";
import { pair } from "./reliability.fixture";

const turns: Usage[] = [
  { input: 11, cacheRead: 16, cacheWrite: 4, output: 9, totalTokens: 40 },
  { input: 22, cacheRead: 23, cacheWrite: 0, output: 15, totalTokens: 60 },
];
const usage = { input: 33, cacheRead: 39, cacheWrite: 4, output: 24, totalTokens: 100 };
const hostile = "</code><script>private()</script>";

function normalized(a: Attempt, run: Run) {
  return seal(attemptSchema.omit({ evidence: true }).parse(withoutDigest(a)), run.manifest);
}

function withoutDigest({ evidence, ...attempt }: Attempt) {
  expect(evidence).toHaveLength(64);
  return attempt;
}

function observed(): [Run, Run] {
  const runs = pair();
  for (const run of runs) {
    run.manifest.adapter = hash("simulated recorder");
    run.manifest.runtime = "simulation";
    run.manifest.identity = identity(run.manifest);
    run.attempts = run.attempts.map((a) => {
      const advanced = {
        ...a,
        callUsage: turns,
        usage,
        outcome: { before: "[]", after: "[1]", changes: [hostile] },
      };
      return normalized(advanced, run);
    });
  }
  return runs;
}

test("host snapshots and per-call usage survive export, approval checks and offline replay", () => {
  const c = compareRuns(...observed());
  const data = JSON.stringify(c) + "\n";
  const replay = verifyRecords(data, hash(data) + "  comparison.json\n");
  expect(decide(replay).action).toBe("promote");
  expect(replay.totals.candidate).toMatchObject({ calls: 24, tokens: 1200 });
  expect(replay.pairs[0].base?.callUsage).toEqual(turns);
  const page = renderReport(replay);
  expect(page).toContain("Final state changed · 1 observed change");
  expect(page).toContain("Full snapshots before and after");
  expect(page).toContain("Tokens by model call");
  expect(page).toContain("&lt;script&gt;private()");
  expect(page).not.toContain(hostile);
  const diagnostics = diagnose(replay.base);
  expect(diagnostics.result.failuresWithChanges).toBe(2);
  expect(diagnostics.result.failures[0].tokensByCall).toEqual([40, 60]);
  expect(JSON.stringify(diagnostics)).not.toContain("private");
});

test("a write followed by an undo remains distinct from zero writes", () => {
  const [base, candidate] = observed();
  const a = base.attempts[0],
    b = candidate.attempts[0];
  a.outcome = { before: "[]", after: "[]", changes: ["add", "undo"] };
  b.outcome = { before: "[]", after: "[]", changes: [] };
  base.attempts[0] = normalized(a, base);
  candidate.attempts[0] = normalized(b, candidate);
  const page = renderReport(compareRuns(base, candidate));
  expect(page).toContain("Final state unchanged · 2 observed changes");
  expect(page).toContain("Final state unchanged · 0 observed changes");
});

test("diagnosis highlights a failed write ahead of a more expensive read", () => {
  const [run] = observed();
  const [read, write] = run.attempts.filter((a) => !a.verified);
  read.outcome = { before: "[]", after: "[]", changes: [] };
  read.elapsedMs++;
  const { result } = diagnose(run);
  expect(result.failuresWithChanges).toBe(1);
  expect(result.mostExpensive[0].caseId).toBe(read.caseId);
  expect(result.failures[0].caseId).toBe(write.caseId);
  expect(result.next).toContain("--case " + write.caseId);
});

test("a process cannot self-certify outcomes or per-turn token measurements", () => {
  const end = { type: "final", usage, answer: "done", calls: 2 };
  expect(() => processTrace(JSON.stringify({ ...end, callUsage: turns }))).toThrow();
  const outcome = { before: "a", after: "b", changes: ["x"] };
  expect(() => processTrace(JSON.stringify({ ...end, outcome }))).toThrow();
});

const corruptions: [string, (attempt: Attempt) => void][] = [
  [
    "missing ledger",
    (a) => {
      delete a.callUsage;
    },
  ],
  [
    "bad category subtotal",
    (a) => {
      a.callUsage![0].input++;
      a.callUsage![0].output--;
    },
  ],
  [
    "omitted turn",
    (a) => {
      a.callUsage!.pop();
    },
  ],
  [
    "unbilled turn",
    (a) => {
      a.callUsage = [usage, { input: 0, cacheWrite: 0, cacheRead: 0, output: 0, totalTokens: 0 }];
    },
  ],
  [
    "unknown total",
    (a) => {
      a.usage = null;
    },
  ],
  [
    "unlogged mutation",
    (a) => {
      a.outcome!.changes = [];
    },
  ],
  [
    "different initial state",
    (a) => {
      a.outcome!.before = "[2]";
    },
  ],
  [
    "removed observation",
    (a) => {
      delete a.outcome;
    },
  ],
  [
    "truncated success",
    (a) => {
      a.events[a.events.length - 2] = "assistant length";
    },
  ],
];
test.each(corruptions)("re-sealed %s blocks a passing decision", (_, mutate) => {
  const [base, candidate] = observed();
  const a = candidate.attempts[1];
  mutate(a);
  candidate.attempts[1] = normalized(a, candidate);
  expect(() => decide(compareRuns(base, candidate))).toThrow();
});

test("a trusted adapter can pass observations and provider events to an independent verifier", () => {
  const scratch =
    process.env.RUNNER_TEMP ||
    (existsSync("../.context/tmp") ? resolve("../.context/tmp") : tmpdir());
  const cwd = mkdtempSync(join(scratch, "outcome-"));
  const write = (path: string, data: string) => writeFileSync(join(cwd, path), data);
  const tsx = createRequire(import.meta.url).resolve("tsx");
  try {
    write("base", "base");
    write("candidate", "candidate");
    write("input", "L0001 publish");
    write("labels", '{"value":"modified"}');
    write(
      "lab.json",
      JSON.stringify({
        version: 1,
        task: "Change state",
        measurement: "provider",
        adapter: "adapter.mjs",
        base: "base",
        candidate: "candidate",
        verifier: "checker.mjs",
        hypothesis: "synthetic",
        timeoutMs: 1000,
        trials: 1,
        cases: [{ id: "x", group: "x", split: "dev", source: "input", labels: "labels" }],
      }),
    );
    write(
      "adapter.mjs",
      `
      export function doctor(){return "synthetic recorder"}
      export async function invoke({ source, code }) {
        return {answer:"done",calls:code==="corrupt"?1:2,usage:${JSON.stringify(usage)},callUsage:${JSON.stringify(turns)},
          outcome:{before:"original",after:code==="base"?"modified":"original",changes:code==="base"?["posted"]:[]},
          events:["assistant toolUse","tool one","assistant stop","settled"],
          tools:[{id:"one",name:"post",args:{},error:false,sent:source,result:source}]}
      }`,
    );
    write(
      "checker.mjs",
      `
      import {readFileSync} from "node:fs"
      const {answer,labels,outcome,events}=JSON.parse(readFileSync(0,"utf8"));
      const correct=answer==="done"&&outcome.after===labels.value&&events.at(-2)==="assistant stop"
      console.log(JSON.stringify({correct,citations:true,format:true,unsupported:false,abstained:false,
        checks:[{name:"saved",pass:correct,detail:"synthetic"}],refs:[{line:1,quote:"publish",toolId:"one"}]}))`,
    );
    function cli(status: number, args: string[]) {
      const p = spawnSync(process.execPath, ["--import", tsx, resolve("scripts/lab.ts"), ...args], {
        cwd,
        env: fixtureEnv(cwd),
        encoding: "utf8",
        timeout: 10000,
      });
      expect(p.status, p.stdout + p.stderr).toBe(status);
      return p.stdout;
    }
    const comparison = JSON.parse(cli(1, ["pair", "--json"])).result;
    expect(comparison.losses).toBe(1);
    expect(comparison.totals.candidate).toMatchObject({ verified: 0, tokens: 100, calls: 2 });
    const text = cli(0, ["inspect", comparison.base.manifest.id, "--case", "x"]);
    expect(text).toContain("Host observation");
    expect(text).toContain("40 + 60");
    expect(text).toContain('Change 1 "posted"');

    // Corrupt accounting must leave a readable failed attempt, with unknown
    // usage and no credit from the verifier. It cannot advance the baseline.
    write("candidate", "corrupt");
    const broken = JSON.parse(cli(2, ["pair", "--json"])).result;
    expect(broken.candidate.attempts[0]).toMatchObject({
      status: "error",
      usage: null,
      grade: null,
      verified: false,
    });
    expect(decide(broken).action).toBe("hold");
    expect(cli(0, ["inspect", broken.candidate.manifest.id])).toContain("Collection failed");
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}, 25000);
