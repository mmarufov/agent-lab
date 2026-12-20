import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { seal } from "./collect.mjs";
import { hash, prepare, writeCases } from "./prepare.mjs";
import { recompute } from "./recompute.mjs";
import { verifyRelease } from "./release.mjs";

const here = fileURLToPath(new URL(".", import.meta.url));
const candidate = hash(readFileSync(join(here, "candidate/index.ts")));
const labels = (outcome) => ({
  outcome,
  facts: [{ name: "signal", any: [[1, "check"]] }],
});

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "pi-release-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const read = (file) => readFileSync(join(root, file), "utf8");
  const json = (file) => JSON.parse(read(file));
  const key = randomBytes(32);
  const run = (script, ...args) =>
    execFileSync(process.execPath, [join(here, script), ...args], {
      cwd: root,
      input: key.toString("hex"),
      stdio: "pipe",
    });
  writeCases(
    root,
    "dev",
    Array.from({ length: 8 }, (_, i) => ({
      id: "dev" + i,
      group: "dev" + i,
      labels: labels("failed"),
      ...prepare(Buffer.from("check dev " + i + "\n")),
    })),
  );
  const selection = Array.from({ length: 16 }, (_, i) => {
    const file = i + ".bin",
      status = i === 12 || i === 13 ? "success" : "failure";
    seal(join(root, file), key, {
      repo: "repo" + i,
      sha: hash(String(i)),
      url: "https://example.org/" + i,
      steps: [["example", status]],
      status,
      raw: Buffer.from("check " + i + "\nend\n").toString("base64"),
    });
    return {
      file,
      cutoff: i >= 14 ? 1 : undefined,
      labels: labels(i < 12 ? "failed" : i < 14 ? "healthy" : "insufficient"),
    };
  });
  seal(join(root, "selection.bin"), key, {
    selection,
    candidates: [{ repo: "test", events: [] }],
  });
  run("lock.mjs", "freeze", root);
  run("lock.mjs", "release", root, candidate);
  const manifest = {
    split: "final",
    task: readFileSync(join(here, "task.txt"), "utf8").trim(),
    verifier: json("receipt.json").grader,
    cases: json("final.json").map(({ id, group, source, labels }) => ({
      id,
      group,
      source: read(source),
      sourceHash: hash(read(source)),
      labelsHash: hash(read(labels)),
    })),
  };
  return { root, read, json, manifest, run };
}

test("offline final config requires both the selected file and the curator release", (t) => {
  const { root, run, json } = fixture(t);
  const config = (lock) =>
    run("config.mjs", root, "modules", "helpers", "final", lock);
  assert.throws(() => config(hash("other")), /Candidate source/);
  const path = join(root, "release.json"),
    release = json("release.json");
  writeFileSync(path, JSON.stringify({ ...release, proposal: hash("other") }));
  assert.throws(() => config(candidate), /candidate lock/);
  writeFileSync(path, JSON.stringify(release));
  config(candidate);
  const actual = json("lab-final.json");
  assert.equal(actual.lock, candidate);
  assert.deepEqual(actual.cases, json("final.json"));
});

test("reconstructed commitment catches reordered, relabeled or substituted inputs", (t) => {
  const { root, manifest, read, json } = fixture(t);
  const check = () => verifyRelease(root, { candidate, manifest });
  const index = check(),
    first = index[0];
  for (const [file, change] of [
    ["final.json", (v) => v.slice(1)],
    ["final.json", (v) => v.reverse()],
    ["final.json", (v) => [v[0], ...v.slice(0, -1)]],
    [
      "final.json",
      (v) => [{ ...v[0], source: "../outside.log" }, ...v.slice(1)],
    ],
    ["receipt.json", (v) => ({ ...v, grader: hash("other") })],
    ["receipt.json", (v) => ({ ...v, task: hash("other") })],
    ["receipt.json", (v) => ({ ...v, dev: [] })],
    ["selection-audit.json", () => []],
    ["release.json", (v) => ({ ...v, holdout: hash("other") })],
    [first.labels, (v) => ({ ...v, outcome: "healthy-" })],
    ["final/" + first.id + ".meta.json", (v) => ({ ...v, url: "other" })],
  ]) {
    const original = read(file);
    writeFileSync(
      join(root, file),
      JSON.stringify(change(json(file)), null, 2) + "\n",
    );
    assert.throws(check, /Final release mismatch/, file);
    writeFileSync(join(root, file), original);
  }
  writeFileSync(join(root, first.source), "L0001 check changed\n");
  assert.throws(check, /source digest/);
});

test("even empty legacy final comparisons must match the released case hashes", (t) => {
  const { root, manifest } = fixture(t);
  const base = hash("base");
  const common = {
    ...manifest,
    identity: hash("inputs"),
    trials: 3,
    measurement: "provider",
  };
  const totals = {
    attempts: 0,
    verified: 0,
    tokens: null,
    perVerified: null,
    correct: 0,
    citations: 0,
    format: 0,
    unsupported: 0,
    abstained: 0,
    timeouts: 0,
    elapsedMs: 0,
    calls: 0,
    tools: 0,
  };
  const report = {
    base: {
      manifest: { ...common, id: "b", variant: "base", sourceHash: base },
      attempts: [],
    },
    candidate: {
      manifest: {
        ...common,
        id: "c",
        variant: "candidate",
        sourceHash: candidate,
        proposal: { hash: candidate, parent: base },
      },
      attempts: [],
    },
    expected: 48,
    totals: { base: totals, candidate: totals },
    wins: 0,
    ties: 0,
    losses: 0,
    regressions: [],
    improvements: [],
    savings: null,
    interval: null,
    withoutLargest: null,
    verdict: "inconclusive",
  };
  assert.equal(recompute(report, root).unknown, 48);
  for (const change of [
    (c) => (c.base.manifest.cases[0].labelsHash = hash("other")),
    (c) => (c.base.manifest.cases[0].sourceHash = hash("other")),
    (c) => c.base.manifest.cases.pop(),
    (c) => (c.base.manifest.task = "other"),
    (c) => (c.base.manifest.verifier = hash("other")),
    (c) =>
      (c.candidate.manifest.sourceHash = c.candidate.manifest.proposal.hash =
        hash("other")),
  ]) {
    const copy = structuredClone(report);
    change(copy);
    assert.throws(() => recompute(copy, root), /Final release mismatch/);
  }
});
