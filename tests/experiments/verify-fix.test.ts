import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import type { Run } from "../../packages/contracts/src/experiment";
import { exportBundle, verifyBundle } from "../../packages/runner/src/bundle";
import { compareRuns } from "../../packages/runner/src/compare";
import { hash, identity, proposalSources, seal } from "../../packages/runner/src/trace";
import { pair } from "./reliability.fixture";

const scratch =
  process.env.RUNNER_TEMP ||
  (existsSync("../.context/tmp") ? resolve("../.context/tmp") : tmpdir());
const tsx = createRequire(import.meta.url).resolve("tsx");
let root: string;
beforeEach(() => {
  root = mkdtempSync(join(scratch, "verify-fix-"));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

// Synthetic boundary tests. One fix among six original passes falls short
// of the 20% promotion target. One unrelated failure persists on both arms.
const before = ["WV", "VV", "VV", "WV"];
const after = ["VV", "VV", "VV", "WV"];
type Data = NonNullable<Parameters<typeof pair>[2]> & {
  before?: string[];
  after?: string[];
  overlap?: "id" | "group" | "source";
  edit?: (run: Run) => void;
};

function save(name: "dev" | "validation", data: Data = {}) {
  const final = name === "validation";
  const arms = pair(data.before ?? before, data.after ?? after, {
    split: final ? "final" : "dev",
    ...data,
  });
  for (const run of arms) {
    const m = run.manifest;
    m.adapter = hash("simulated provider");
    m.runtime = "simulated";
    if (final) {
      // Re-issue independent cases and pair IDs. Negative controls share
      // exactly one ID, group or source while every other field stays fresh.
      const suffix = (i: number, key: Data["overlap"]) =>
        data.overlap === key && i === 0 ? "" : "-validation";
      m.id += "-validation";
      if (m.series) {
        m.series.base += "-validation";
        m.series.candidate += "-validation";
      }
      for (const [i, c] of m.cases.entries()) {
        const old = c.id;
        c.id += suffix(i, "id");
        c.group += suffix(i, "group");
        c.source += suffix(i, "source");
        c.sourceHash = hash(c.source);
        for (const a of run.attempts.filter((t) => t.caseId === old)) {
          a.id += "-validation";
          a.caseId = c.id;
          a.tools[0].result = a.tools[0].sent = c.source;
        }
      }
    }
    data.edit?.(run);
    m.identity = identity(m);
    run.attempts = run.attempts.map(({ evidence, ...a }) => {
      expect(evidence).toBeTruthy();
      return seal(a, m);
    });
  }
  const c = compareRuns(...arms);
  exportBundle(c, join(root, name));
  return c;
}

function cli(code: number, ...args: string[]) {
  const p = spawnSync(
    process.execPath,
    ["--import", tsx, resolve("scripts/lab.ts"), ...args, "--json"],
    { cwd: root, encoding: "utf8", timeout: 15000 },
  );
  expect(p.status, p.stderr + p.stdout).toBe(code);
  const body = JSON.parse(p.stdout);
  expect(body.exitCode).toBe(code);
  expect(body.error?.message ?? "").not.toMatch(/Unknown command/i);
  return body;
}
const target = ["verify-fix", "dev", "--case", "case-0"];
const validation = ["--validation", "validation"];

it("refuses separately collected development arms even when every trial matches", () => {
  save("dev", { unpaired: true });
  expect(cli(2, ...target, "--out", "fix.md").error.message).toMatch(/paired development/i);
  expect(existsSync(join(root, "fix.md"))).toBe(false);
});

it("separates the targeted repair from broad improvement, release and source changes", () => {
  const dev = save("dev", { time: 110, tokens: 110 });
  const final = save("validation", { time: 110, tokens: 110 });
  const args = [...target, ...validation, "--require", "synthetic", "--out", "fix.md"];
  const { result } = cli(0, ...args);
  expect(result).toMatchObject({
    status: "pass",
    target: "case-0",
    needsDecision: true,
    targetPasses: { baseline: 1, candidate: 2, trials: 2 },
    development: { comparison: dev.id, budget: "pass", tokenChange: 10, timeChange: 10 },
    validation: {
      comparison: final.id,
      budget: "pass",
      failures: { unchanged: 1, added: 0, unknown: 0 },
      release: "fail",
    },
  });
  const path = join(root, "fix.md");
  const text = readFileSync(path, "utf8");
  expect(text).toContain("case-0");
  expect(text).toContain(dev.id);
  expect(text).toContain(final.id);
  expect(text).not.toMatch(/L0001|confirmed 0|readFileSync|L9000/);
  expect(cli(2, ...args).error).toBeDefined();
  expect(readFileSync(path, "utf8")).toBe(text);
  expect(cli(1, "gate", "validation", "--release").result.status).toBe("fail");
  expect(existsSync(join(root, ".agent-lab"))).toBe(false);
});

it("accepts a fresh control set with no regression and no further gain", () => {
  save("dev");
  save("validation", { before: after });
  const { result } = cli(0, ...target, ...validation);
  expect(result.status).toBe("pass");
  expect(result.validation).toBeDefined();
});

it("withholds credit when every validation control fails on both sides", () => {
  save("dev");
  const wrong = ["WW", "WW"];
  save("validation", { before: wrong, after: wrong });
  const { result } = cli(2, ...target, ...validation);
  expect(result).toMatchObject({
    status: "unknown",
    needsDecision: false,
    targetPasses: { baseline: 1, candidate: 2, trials: 2 },
    validation: { passed: 0, failures: { added: 0, unchanged: 4, unknown: 0 } },
  });
  expect(result.problems.join(" ")).toMatch(/no passing validation/i);
});

it.each([
  ["lost control", { after: ["VV", "WV", ...after.slice(2)] }],
  ["excessive time", { time: 111 }],
  ["excessive usage", { tokens: 111 }],
] satisfies [string, Data][])("rejects fresh validation with %s", (_, data) => {
  save("dev");
  save("validation", data);
  expect(cli(1, ...target, ...validation).result.status).toBe("fail");
});

it("measures an exact required check even when both answers were verified", () => {
  save("dev", {
    before: after,
    edit(run) {
      for (const [i, a] of run.attempts.entries()) {
        const check = (pass: boolean) => ({ name: "authorized", pass, detail: "private detail" });
        a.grade!.checks.push(check(true), check(i !== 1 || run.manifest.variant === "candidate"));
      }
    },
  });
  expect(cli(2, ...target).result.status).toBe("unknown");
  const { result } = cli(0, ...target, "--require", "authorized");
  expect(result.status).toBe("pass");
  expect(result.targetPasses).toEqual({ baseline: 1, candidate: 2, trials: 2 });
  expect(result.validation).toBeUndefined();
  expect(JSON.stringify(result)).not.toContain("private detail");
});

it("keeps measured costs visible when an unmatched requirement prevents a verdict", () => {
  save("dev", { tokens: 120, time: 115 });
  const { result } = cli(2, ...target, "--require", "absent");
  expect(result).toMatchObject({
    status: "unknown",
    development: { tests: "unknown", budget: "fail", tokenChange: 20, timeChange: 15 },
  });
  expect(result.problems.join(" ")).not.toMatch(/lacks complete trusted usage/i);
});

it("counts lost optional checks by trial without turning them into required failures", () => {
  save("dev", {
    edit({ manifest, attempts }) {
      for (const a of attempts) {
        const pass = manifest.variant === "base" || a.caseId !== "case-1";
        a.grade!.checks.push(
          { name: "authorized", pass, detail: "private diagnostic" },
          { name: "journal", pass: pass || a.trial === 2, detail: "private diagnostic" },
        );
      }
    },
  });
  const { result } = cli(0, ...target);
  expect(result).toMatchObject({
    status: "pass",
    development: { diagnosticLosses: 2, failures: { added: 0 } },
  });
  expect(JSON.stringify(result)).not.toContain("private diagnostic");
  const required = cli(1, ...target, "--require", "authorized", "--require", "journal").result;
  expect(required.development).toMatchObject({ diagnosticLosses: 0, failures: { added: 2 } });
});

it.each(["dev", "validation"] as const)(
  "rejects an added required check failure on a previously failed %s trial",
  (name) => {
    const edit = (run: Run) => {
      for (const [i, a] of run.attempts.entries()) {
        const pass =
          run.manifest.variant === "base" ||
          i !== 6 ||
          run.manifest.split !== (name === "dev" ? "dev" : "final");
        a.grade!.checks.push({ name: "authorized", pass, detail: "private" });
      }
    };
    save("dev", { edit });
    save("validation", { edit });
    expect(cli(1, ...target, ...validation, "--require", "authorized").result.status).toBe("fail");
  },
);

it.each([
  [
    "target still fails on one repeat without a regression",
    { before: ["WW", ...before.slice(1)], after: ["WV", ...after.slice(1)] },
  ],
  ["another case lost a pass", { after: ["VV", "WV", ...after.slice(2)] }],
  ["token increase above budget", { tokens: 111 }],
  ["time increase above budget", { time: 111 }],
] satisfies [string, Data][])("rejects the repair when %s", (_, data) => {
  save("dev", data);
  expect(cli(1, ...target).result.status).toBe("fail");
});

it.each([
  ["target never failed", { before: after }],
  ["missing provider usage", { tokens: null }],
  ["fixture", { measurement: "fixture" }],
  [
    "incomplete pair",
    {
      edit: (run: Run) => {
        if (run.manifest.variant === "candidate") run.attempts.pop();
      },
    },
  ],
  [
    "unlabeled probe",
    {
      edit: (run: Run) =>
        run.attempts[3].grade!.checks.push({ name: "labeled", pass: false, detail: "probe" }),
    },
  ],
] satisfies [string, Data][])("withholds credit for %s", (_, data) => {
  save("dev", data);
  expect(cli(2, ...target).result).toMatchObject({ status: "unknown", needsDecision: false });
});

it.each(["group", "source", "id"] as const)(
  "rejects a final set reusing a development %s",
  (overlap) => {
    save("dev");
    save("validation", { overlap });
    expect(cli(2, ...target, ...validation).error).toBeDefined();
  },
);

it.each(["id", "group"] as const)(
  "rejects a development %s reused in uppercase on validation",
  (field) => {
    save("dev");
    save("validation", {
      overlap: field,
      edit({ manifest, attempts }) {
        const row = manifest.cases[0];
        const old = row.id;
        row[field] = row[field].toUpperCase();
        for (const a of attempts) if (a.caseId === old) a.caseId = row.id;
      },
    });
    expect(cli(2, ...target, ...validation).error).toBeDefined();
  },
);

it.each([
  ["one group", { groups: ["one", "one", "one", "one"] }],
  ["one group in mixed case", { groups: ["one", "ONE", "One", "one"] }],
  ["one trial", { before: ["W", "V"], after: ["V", "V"] }],
  ["an unlocked pair", { unpaired: true }],
  ["a development split", { split: "dev" }],
  [
    "reused run IDs",
    {
      edit({ manifest: m }) {
        m.id = m.id.replace(/-validation$/, "");
        m.series!.base = m.series!.base.replace(/-validation$/, "");
        m.series!.candidate = m.series!.candidate.replace(/-validation$/, "");
      },
    },
  ],
  [
    "another model runtime",
    {
      edit: (run: Run) => {
        run.manifest.runtime = "another model";
      },
    },
  ],
  [
    "a changed verifier",
    {
      edit: (run: Run) => {
        run.manifest.verifier = hash("different verifier");
      },
    },
  ],
] satisfies [string, Data][])("rejects validation with %s", (_, data) => {
  save("dev");
  save("validation", data);
  expect(cli(2, ...target, ...validation).error).toBeDefined();
});

it("refuses a sealed validation bundle from a different candidate", () => {
  save("dev");
  const validationCode = proposalSources(pair()[1].manifest.proposal!).candidate;
  save("validation", {
    edit({ manifest: m }) {
      const candidate = hash(validationCode.replace("import ", "import  "));
      m.series!.lock = candidate;
      if (m.proposal) {
        m.proposal.diff = m.proposal.diff.replace("+import ", "+import  ");
        m.proposal.hash = m.sourceHash = candidate;
      }
    },
  });
  expect(cli(2, ...target, ...validation).error).toBeDefined();
});

it("rejects invalid CLI inputs, unknown requirements and corrupted evidence before writing", () => {
  save("dev");
  save("validation");
  expect(cli(2, "verify-fix", "validation", "--case", "case-0-validation").error).toBeDefined();
  expect(cli(2, "verify-fix", "dev").error).toBeDefined();
  expect(cli(2, "verify-fix", "dev", "--case", "absent").error).toBeDefined();
  expect(cli(2, ...target, "--require", "absent").result.status).toBe("unknown");
  writeFileSync(join(root, "validation", "comparison.json"), "{}");
  expect(cli(2, ...target, ...validation, "--out", "fix.md").error).toBeDefined();
  expect(existsSync(join(root, "fix.md"))).toBe(false);
});

it("preserves both sealed input bundles even through a symlinked output directory", () => {
  const dev = save("dev");
  const final = save("validation");
  symlinkSync(join(root, "validation"), join(root, "link"), "dir");
  for (const dir of ["dev", "validation", "link"]) {
    expect(cli(2, ...target, ...validation, "--out", dir + "/summary.md").error).toBeDefined();
    expect(existsSync(join(root, dir, "summary.md"))).toBe(false);
  }
  expect(verifyBundle(join(root, "dev")).id).toBe(dev.id);
  expect(verifyBundle(join(root, "validation")).id).toBe(final.id);
});

it("prepares an exact repair for review without changing source, evidence or version history", () => {
  const dev = save("dev");
  const final = save("validation", { before: after });
  const source = proposalSources(dev.candidate.manifest.proposal!);
  const read = (name: string) => readFileSync(join(root, name), "utf8");
  writeFileSync(join(root, "agent file.mjs"), source.base);
  const args = [...target, ...validation, "--draft", "draft", "--target", "agent file.mjs"];
  const { result } = cli(0, ...args);
  expect(result).toMatchObject({
    action: "draft",
    needsDecision: false,
    status: "pass",
    files: ["draft/REVIEW.md", "draft/change.patch"],
  });
  const notes = read("draft/REVIEW.md");
  expect(notes).toContain(dev.id);
  expect(notes).toContain(final.id);
  expect(notes).toContain("Automatic promotion withheld");
  expect(notes).not.toMatch(/L0001|confirmed 0|readFileSync|L9000/);
  const checked = spawnSync("git", ["apply", "--check", "draft/change.patch"], {
    cwd: root,
    encoding: "utf8",
  });
  expect(checked.status, checked.stderr).toBe(0);
  expect(read("agent file.mjs")).toBe(source.base);
  // Do the application in a disposable directory independent of a containing repo.
  const applied = spawnSync("git", ["apply", "--no-index", "draft/change.patch"], {
    cwd: root,
    encoding: "utf8",
    env: { ...process.env, GIT_CEILING_DIRECTORIES: dirname(root) },
  });
  expect(applied.status, applied.stderr).toBe(0);
  expect(read("agent file.mjs")).toBe(source.candidate);
  writeFileSync(join(root, "agent file.mjs"), source.base);
  expect(cli(2, ...args).error).toBeDefined();
  expect(read("draft/REVIEW.md")).toBe(notes);
  expect(verifyBundle(join(root, "validation")).id).toBe(final.id);
  expect(verifyBundle(join(root, "dev")).id).toBe(dev.id);
  expect(existsSync(join(root, ".agent-lab"))).toBe(false);
  cli(0, ...target, "--draft", "copies");
  expect(read("copies/before")).toBe(source.base);
  expect(read("copies/after")).toBe(source.candidate);
  expect(read("copies/REVIEW.md")).toContain("Development evidence only");
});

it("refuses ambiguous drafts, stale source, and new regressions", () => {
  save("dev");
  save("validation", { time: 111 });
  writeFileSync(join(root, "stale"), "local edits");
  const draft = ["--draft", "draft"];
  for (const args of [
    [...draft, ...validation],
    [...draft, "--target", "stale"],
    ["--target", "stale"],
    [...draft, "--out", "note"],
    [...draft, "--run", "--max-attempts", "8", "--config", "lab.json", "--bundle", "unused"],
    ["--draft", "dev/note"],
  ])
    expect(cli(2, ...target, ...args).error).toBeDefined();
  expect(existsSync(join(root, "draft"))).toBe(false);
  expect(existsSync(join(root, "note"))).toBe(false);
  expect(verifyBundle(join(root, "dev")).base.manifest.split).toBe("dev");
});
