import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { generateCases } from "../../packages/cli/src/cases";
import { setup } from "../../packages/cli/src/setup";
import { exportBundle } from "../../packages/runner/src/bundle";
import { compareRuns } from "../../packages/runner/src/compare";
import { hash } from "../../packages/runner/src/trace";
import { pair } from "./reliability.fixture";

const scratch =
  process.env.RUNNER_TEMP ||
  (existsSync("../.context/tmp") ? resolve("../.context/tmp") : tmpdir());
let root: string;
beforeEach(() => {
  root = mkdtempSync(join(scratch, "cases-"));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const file = (path: string) => join(root, path);
const write = (path: string, data: string | Buffer) =>
  writeFileSync(file(path), data);
const read = (path: string) => readFileSync(file(path), "utf8");
const generate = (input?: string, out?: string) =>
  generateCases({ input, out, cwd: root });
const target = "agent-lab.cases.json";
const draft = "agent-lab.cases.draft.json";
const example = { input: "a", expected: "A" };

it("only discovers an unambiguous source and previews without emitting case contents", () => {
  write(".env", "private");
  write("package.json", '{"scripts":{"install":"touch unwanted"}}');
  expect(generate().result).toMatchObject({ status: "discovery", sources: [], next: "agent-lab guide cases" });
  const data =
    '\uFEFF{"input":"private question","expected":"private answer"}\r\n\n' +
    '{"inputs":{"query":"hi"},"reference_outputs":{"answer":"Hello"},"metadata":{"dataset_split":["dev"]}}\r\n';
  write("examples.jsonl", data);
  const preview = generate();
  expect(preview).toMatchObject({
    exitCode: 0,
    result: {
      status: "ready",
      out: null,
      source: "examples.jsonl",
      cases: 2,
      missing: 0,
      sourceHash: hash(data),
      provenance: [
        { row: 1, label: "expected" },
        { row: 2, label: "reference_outputs" },
      ],
    },
  });
  expect(JSON.stringify(preview)).not.toContain("private");
  expect(readdirSync(root).sort()).toEqual([
    ".env",
    "examples.jsonl",
    "package.json",
  ]);
  write("evals.json", JSON.stringify(example));
  expect(generate(undefined, target)).toMatchObject({
    exitCode: 2,
    result: { status: "discovery", sources: ["evals.json", "examples.jsonl"] },
  });
  expect(existsSync(file(target))).toBe(false);
});

it("produces reviewed setup cases, preserving explicit groups and vocabulary", () => {
  write(
    "agent.mjs",
    "export default function run(input) { return input.toUpperCase() }\n",
  );
  write(
    "evals.json",
    JSON.stringify({
      task: "Uppercase",
      trials: 3,
      allowedAnswers: ["A", "B"],
      examples: [
        {
          id: "first-case",
          group: "same",
          inputs: { question: "a" },
          reference_outputs: { output: "A" },
          outputs: { answer: "untrusted" },
        },
        {
          input: { text: "b" },
          expected: "B",
          metadata: { split: "train", email: "discard-me" },
          group: "same",
        },
      ],
    }),
  );
  expect(generate("./evals.json", target)).toMatchObject({
    exitCode: 0,
    result: { status: "ready", missing: 0, out: target },
  });
  expect(JSON.parse(read(target))).toEqual({
    task: "Uppercase",
    trials: 3,
    allowedAnswers: ["A", "B"],
    cases: [
      {
        id: "first-case",
        group: "same",
        split: "dev",
        input: "a",
        expected: "A",
      },
      {
        id: "case-" + hash("b").slice(0, 16),
        group: "same",
        split: "dev",
        input: "b",
        expected: "B",
      },
    ],
  });
  expect(statSync(file(target)).mode & 0o077).toBe(0);
  const setupResult = setup({
    cwd: root,
    assets: resolve("packages/cli/src"),
    repo: true,
  });
  expect(setupResult.result).toMatchObject({ status: "created" });
  expect(JSON.parse(read(".agent-lab/setup/lab.json"))).toMatchObject({
    trials: 3,
  });
  expect(read(".agent-lab/setup/input-1.txt")).toBe('L0001 "a"\n');
});

it("never converts observed answers into references and lets a human complete the draft", () => {
  write(
    "traces.json",
    JSON.stringify({
      rows: [
        { input: "one", output: "do-not-use", scores: { accuracy: 1 } },
        { inputs: { query: "two" }, outputs: { answer: "do-not-use" } },
        {
          messages: [
            { role: "user", content: "three" },
            { role: "assistant", content: "do-not-use" },
          ],
        },
        {
          inputs: { messages: [{ role: "user", content: "four" }] },
          expected: null,
          answer: "do-not-use",
        },
        { input: "five", expected: { label: "FIVE" }, output: "do-not-use" },
      ],
    }),
  );
  expect(() => generate("traces.json", target)).toThrow(/missing references/);
  expect(existsSync(file(target))).toBe(false);
  const first = generate(undefined, draft);
  expect(first).toMatchObject({
    exitCode: 2,
    result: { status: "draft", missing: 4, cases: 5 },
  });
  expect(read(draft)).not.toContain("do-not-use");
  const data = JSON.parse(read(draft));
  expect(data.cases.map((c: typeof example) => c.expected)).toEqual([
    null,
    null,
    null,
    null,
    "FIVE",
  ]);
  data.cases.reverse();
  for (const row of data.cases) row.expected = row.input.toUpperCase();
  write(draft, JSON.stringify(data));
  expect(generate(draft, target).exitCode).toBe(0);
  expect(JSON.parse(read(target))).toEqual(data);
});

it.each([
  { split: "final" },
  { metadata:{ isHoldout:true } },
  { metadata:{ held_out:true } },
  { datasetSplit:"final" },
  { split: "unknown" },
  { metadata: { dataset_split: ["dev", "test"] } },
  { splits: [] },
  { metadata: { holdout: true } },
  { hidden: true },
  { is_final: true },
])(
  "rejects marked holdouts in rows and envelopes before writing (%j)",
  (flag) => {
    for (const data of [
      { ...flag, examples: [example] },
      [example, { input: "secret", ...flag }],
    ]) {
      write("evals.json", JSON.stringify(data));
      expect(() => generate(undefined, draft)).toThrow(/held-out/);
      expect(existsSync(file(draft))).toBe(false);
    }
  },
);

it.each([
  [[example, { ...example, expected: "B" }], /Duplicate/],
  [
    [
      { ...example, id: "A" },
      { input: "b", id: "a" },
    ],
    /Duplicate/,
  ],
  [{ input: { question: "a", context: "b" } }, /structured/],
  [{ input: "a", expected: { answer: "A", other: 1 } }, /structured/],
  [{ input: "a", expected: "A", reference_outputs: "A" }, /one input/],
  [{ input: "a", inputs: { query: "b" } }, /one input/],
  [
    {
      messages: [
        { role: "system", content: "prompt" },
        { role: "user", content: "hi" },
      ],
    },
    /multi-turn/,
  ],
  [{ input: "x", id: "../x" }, /valid id/],
  [{ input: "x", expected: "" }, /nonempty/],
  [{ cases: [example], allowedAnswers: ["B"] }, /allowedAnswers/],
  [{ cases: [example], trials: 101 }, /trials/],
  [Array.from({ length: 1001 }, (_, i) => ({ input: String(i) })), /1000/],
  [{ input: "bad\u0000" }, /NUL/],
  [{ input: "bad\ud800" }, /UTF-8/],
] as const)("refuses ambiguous or unsafe mappings #%#", (data, reason) => {
  write("dataset.json", JSON.stringify(data));
  expect(() => generate(undefined, draft)).toThrow(reason);
  expect(existsSync(file(draft))).toBe(false);
});

it("fails closed on invalid data and never prints parse errors containing raw input", () => {
  write("examples.jsonl", JSON.stringify(example) + '\n\n{"private":');
  expect(() => generate()).toThrow(
    /^Invalid JSON at line 3\. Check the file format\.$/,
  );
  write("examples.jsonl", Buffer.from([0xff]));
  expect(() => generate()).toThrow(/UTF-8/);
  write("examples.jsonl", " ".repeat(1024 * 1024 + 1));
  expect(() => generate()).toThrow(/1 MiB/);
  write(
    "examples.jsonl",
    JSON.stringify({ input: "x".repeat(1024 * 1024 - 20) }),
  );
  expect(() => generate()).toThrow(/Generated cases exceed/);
  for (const raw of [
    '{"input":"sk-abcdefghijklmnop"}',
    '{"input":"s\\u006b-abcdefghijklmnop"}',
    '{"input":"Bearer abcdefghijklmnop"}',
  ]) {
    write("examples.jsonl", raw);
    expect(() => generate(undefined, draft)).toThrow(/credential/);
    expect(existsSync(file(draft))).toBe(false);
  }
});

it("restricts reads and writes to local regular files and never overwrites", () => {
  mkdirSync(file("data"));
  write("data/source.json", JSON.stringify(example));
  symlinkSync(file("data"), file("link"));
  symlinkSync(file("data/source.json"), file("other.json"));
  for (const bad of [
    "../other.json",
    file("other.json"),
    ".hidden.json",
    "link/source.json",
    "other.json",
  ]) {
    expect(() => generate(bad)).toThrow();
    expect(() => generate("data/source.json", bad)).toThrow();
  }
  expect(() => generate("data/source.json", "overwrite.txt")).toThrow(/\.json/);
  expect(generate("data/source.json", target).exitCode).toBe(0);
  const prior = read(target);
  write(
    "data/source.json",
    JSON.stringify({ input: "changed", expected: "CHANGED" }),
  );
  expect(() => generate("data/source.json", target)).toThrow(/exists/);
  expect(read(target)).toBe(prior);
});

it("reconstructs only dev inputs, one per task, from a verified comparison and flags regressions", () => {
  const comparison = compareRuns(
    ...pair(["VV", "VV"], ["VW", "VV"], { split: "dev" }),
  );
  exportBundle(comparison, file("comparison"));
  expect(generate("comparison", draft)).toMatchObject({
    exitCode: 2,
    result: {
      sourceHash: hash(read("comparison/comparison.json")),
      comparison: comparison.id,
      regressionRows: [1],
      cases: 2,
      missing: 2,
    },
  });
  expect(JSON.parse(read(draft)).cases).toEqual(
    [0, 1].map((i) => ({
      id: "case-" + i,
      group: "case-" + i,
      input: "confirmed " + i,
      split: "dev",
      expected: null,
    })),
  );
  write("comparison/comparison.json", read("comparison/comparison.json") + " ");
  expect(() => generate("comparison")).toThrow(/verify-bundle/);
  exportBundle(compareRuns(...pair()), file("final"));
  expect(() => generate("final", "another.json")).toThrow(/Only development/);
  expect(existsSync(file("another.json"))).toBe(false);
});

it("preserves SDK tool checks and refuses invalid names or duplicates", () => {
  write(
    "examples.json",
    JSON.stringify({ cases: [example], requiredTools: ["inventory_lookup"] }),
  );
  expect(generate(undefined, target).exitCode).toBe(0);
  expect(JSON.parse(read(target)).requiredTools).toEqual(["inventory_lookup"]);
  for (const requiredTools of [[], ["lookup", "lookup"], ["/path"]]) {
    write("examples.json", JSON.stringify({ cases: [example], requiredTools }));
    expect(() => generate()).toThrow(/requiredTools/);
  }
});

it("reads only known setup evidence paths and advises merging with an existing workload", () => {
  write(target, "unchanged");
  const comparison = compareRuns(
    ...pair(["VV", "VV"], ["VW", "VV"], { split: "dev" }),
  );
  for (const dir of [".agent-lab/setup", ".agent-lab/setups/next-study"]) {
    mkdirSync(file(dir), { recursive: true });
    exportBundle(comparison, file(dir + "/evidence"));
    expect(generate(dir + "/evidence")).toMatchObject({
      exitCode: 2,
      result: { status: "draft", regressionRows: [1] },
    });
  }
  expect(generate(".agent-lab/setup/evidence", draft).text).toMatch(
    /Merge reviewed/,
  );
  expect(() => generate(".agent-lab/setup/evidence/comparison.json")).toThrow(
    /non-hidden/,
  );
  symlinkSync(file(".agent-lab/setup"), file(".agent-lab/setups/link"));
  expect(() => generate(".agent-lab/setups/link/evidence")).toThrow(/symlinks/);
  expect(read(target)).toBe("unchanged");
});
