import { spawnSync } from "node:child_process";
import {
  existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync,
  statSync, symlinkSync, writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { share } from "../../packages/cli/src/privacy";
import { exportBundle } from "../../packages/runner/src/bundle";
import { compareRuns } from "../../packages/runner/src/compare";
import { claimDirectory } from "../../packages/runner/src/writer";
import { pair } from "./reliability.fixture";

const scratch = process.env.RUNNER_TEMP ||
  (existsSync("../.context/tmp") ? resolve("../.context/tmp") : tmpdir());
const tsx = createRequire(import.meta.url).resolve("tsx");
const tag = "private-marker-b4c1";
let root: string;
beforeEach(() => {
  root = mkdtempSync(join(scratch, "privacy-"));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function command(status: number, ...args: string[]) {
  const p = spawnSync(process.execPath, [
    "--import", tsx, resolve("packages/cli/src/checkout.ts"), ...args,
  ], { cwd: root, encoding: "utf8", timeout: 15000 });
  expect(p.status, p.stderr + p.stdout).toBe(status);
  return p;
}

function bundle() {
  const records = pair(["VW", "WV"], ["WV", "VV"], {
    groups: [tag, "group"], split: tag,
  });
  exportBundle(compareRuns(...records), join(root, tag));
}

it("shares only the approved metrics after offline verification", () => {
  bundle();
  const file = tag + ".json";
  const { stdout, stderr } = command(0, "share", tag, "--out", file, "--json");
  expect(stderr).toBe("");
  const result = JSON.parse(stdout).result;
  const totals = {
    attempts: 4, verified: 2, unsupported: 0, timeouts: 0,
    calls: 8, tools: 4, tokens: 400, elapsedMs: 400,
  };
  expect(result).toStrictEqual({
    version: 1, measurement: "provider", expected: 4, scored: 4, unscored: 0,
    fixed: 2, lost: 1, sameReplyDifferentEffects: 0,
    base: totals, candidate: { ...totals, verified: 3 },
  });
  expect(stdout).not.toContain(tag);
  const path = join(root, file);
  expect(statSync(path).mode & 0o777).toBe(0o600);
  expect(readFileSync(path, "utf8")).toEqual(JSON.stringify(result, null, 2) + "\n");
  expect(JSON.parse(command(0, "share", tag).stdout)).toEqual(result);
}, 30000);

it("counts incomplete pairs separately and never relabels fixture usage", () => {
  const records = pair(["VW", "WV"], ["WV", "VV"]);
  records[1].attempts.pop();
  exportBundle(compareRuns(...records), join(root, "partial"));
  expect(share(join(root, "partial")).result).toMatchObject({
    expected: 4, scored: 3, unscored: 1, fixed: 2, lost: 1,
  });
  expect(share("packages/cli/demo").result).toMatchObject({
    measurement: "fixture", expected: 2, lost: 1,
  });
});

it("preserves evidence and hides paths and diagnostics even on invalid input", () => {
  bundle();
  const out = join(root, tag + ".json");
  writeFileSync(out, tag);
  const failures = [
    command(2, "share", tag, "--out", out, "--json"),
    command(2, "share", tag, "--out", join(tag, "new"), "--json"),
    command(2, "share", "--" + tag, "--json"),
  ];
  expect(readFileSync(out, "utf8")).toBe(tag);
  expect(readdirSync(join(root, tag)).sort()).toEqual(["SHA256SUMS", "comparison.json"]);
  writeFileSync(join(root, tag, "comparison.json"), tag);
  failures.push(command(2, "share", tag, "--out", "other", "--json"));
  for (const p of failures) {
    expect(p.stdout + p.stderr).not.toContain(tag);
    expect(p.stdout + p.stderr).not.toContain(root);
    expect(JSON.parse(p.stdout).error.message).toBeTruthy();
  }
  expect(existsSync(join(root, "other"))).toBe(false);
}, 60000);

it("warns about private exports on stderr and resolves linked parents", () => {
  bundle();
  mkdirSync(join(root, ".agent-lab"));
  symlinkSync(root, join(root, ".agent-lab", "external"));
  for (const path of ["report.html", ".agent-lab/external/linked.html"]) {
    const { stderr, stdout } = command(0, "report", tag, "--out", path, "--json");
    expect(JSON.parse(stderr).warning).toMatch(/tracked by Git/);
    expect(stderr).not.toContain(tag);
    expect(JSON.parse(stdout).exitCode).toBe(0);
  }
  expect(spawnSync("git", ["init", "-q"], { cwd: root }).status).toBe(0);
  const ignore = join(root, ".agent-lab", ".gitignore");
  writeFileSync(ignore, "cache/\n");
  const visible = command(0, "report", tag, "--out", ".agent-lab/visible.html", "--json");
  expect(JSON.parse(visible.stderr).warning).toMatch(/tracked by Git/);
  expect(readFileSync(ignore, "utf8")).toBe("cache/\n");
  writeFileSync(ignore, "*\n");
  const scoped = command(0, "report", tag, "--out", ".agent-lab/report.html");
  expect(scoped.stderr).toBe("");
}, 45000);

function logs() {
  const [record] = pair(["V"], ["W"]);
  const [attempt] = record.attempts;
  const { id } = record.manifest;
  const dir = join(root, ".agent-lab", id);
  const raw = join(dir, "private", attempt.id);
  mkdirSync(raw, { recursive: true });
  mkdirSync(join(dir, "attempts"));
  const row = join(dir, "attempts", attempt.caseId + "-1.json");
  writeFileSync(join(dir, "manifest.json"), JSON.stringify(record.manifest));
  writeFileSync(row, JSON.stringify(attempt));
  for (const name of [
    "events.jsonl", "stderr", "error.txt", "provider-1.json", "request-0.json", "stream-0.json",
    "verifier.mjs", "disk.json", "rpc.json", "before.json", "after.json", "request-custom.json",
  ])
    writeFileSync(join(raw, name), tag);
  return { dir, id, raw, row };
}

it("requires a matching preview, excludes active writers and preserves judgments", () => {
  const { id, raw, row, dir } = logs();
  const before = readFileSync(row);
  const preview = JSON.parse(command(0, "clean-logs", id, "--json").stdout).result;
  expect(preview).toMatchObject({
    preview: true, files: 6, bytes: tag.length * 6,
    counts: { diagnostics: 2, model: 3, events: 1 },
  });
  expect(readdirSync(raw)).toHaveLength(12);
  const release = claimDirectory(dir, "Run");
  try {
    command(2, "clean-logs", id, "--apply", preview.digest);
  } finally {
    release();
  }
  expect(readdirSync(raw)).toHaveLength(12);
  writeFileSync(join(raw, "stderr"), "new data");
  command(2, "clean-logs", id, "--apply", preview.digest);
  expect(readdirSync(raw)).toHaveLength(12);
  const refreshed = JSON.parse(command(0, "clean-logs", id, "--json").stdout).result;
  const result = command(0, "clean-logs", id, "--apply", refreshed.digest, "--json");
  expect(JSON.parse(result.stdout).result).toMatchObject({ preview: false, files: 6 });
  expect(readdirSync(raw).sort()).toEqual([
    "after.json", "before.json", "disk.json", "request-custom.json", "rpc.json", "verifier.mjs",
  ]);
  expect(readFileSync(row)).toEqual(before);
  expect(command(0, "clean-logs", id).stdout).toContain("0 raw logs");
}, 60000);

it("refuses to follow a link, delete shared files or clean an incomplete run", () => {
  const { id, raw, row } = logs();
  const file = join(raw, "stderr");
  symlinkSync(file, join(raw, "model.json"));
  command(2, "clean-logs", id);
  rmSync(join(raw, "model.json"));
  linkSync(file, join(root, "copy"));
  command(2, "clean-logs", id);
  rmSync(join(root, "copy"));
  rmSync(row);
  command(2, "clean-logs", id);
  expect(readFileSync(file, "utf8")).toBe(tag);
}, 45000);
