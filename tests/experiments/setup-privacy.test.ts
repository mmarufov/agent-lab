import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { generateCases } from "../../packages/cli/src/cases";
import { setup } from "../../packages/cli/src/setup";

const scratch =
  process.env.RUNNER_TEMP || (existsSync("../.context/tmp") ? resolve("../.context/tmp") : tmpdir());
const target = "agent-lab.cases.json";
let cwd: string;
const file = (name: string) => join(cwd, name);
const connect = () => setup({ cwd, assets: resolve("packages/cli/src"), repo: true });
const redactedError = expect.objectContaining({
  message: expect.not.stringContaining("SYNTHETIC_ONLY"),
});

beforeEach(() => {
  cwd = mkdtempSync(join(scratch, "setup-privacy-"));
  writeFileSync(file("agent.mjs"), "export default value => value");
});
afterEach(() => rmSync(cwd, { recursive: true, force: true }));

it.each([
  ["credential in the input", { input: "password=SYNTHETIC_ONLY" }],
  ["credential in the label", { expected: "Bearer SYNTHETIC_ONLY" }],
  ["credential in the case ID", { id: "ghp_SYNTHETIC_ONLY" }],
  ["empty label", { expected: "" }],
  ["whitespace-only label", { expected: " \t\n" }],
] as const)("rejects %s before import or direct setup writes files", (_, change) => {
  const row = { input: "Hello", expected: "Hello", ...change };
  // Check decoded values even if the original JSON escapes a separator.
  const data = JSON.stringify({ task: "Echo", cases: [row] }).replace("=", "\\u003d");
  writeFileSync(file("evals.json"), data);
  expect(() => generateCases({ cwd, input: "evals.json", out: target })).toThrow(redactedError);
  expect(existsSync(file(target))).toBe(false);

  writeFileSync(file(target), data);
  expect(connect).toThrow(redactedError);
  expect(existsSync(file(".agent-lab"))).toBe(false);
});

it("preserves meaningful whitespace in exact-match labels across import and setup", () => {
  const expected = "  0012\n";
  writeFileSync(file("evals.json"), JSON.stringify([{ input: "Order 0012", expected }]));
  expect(generateCases({ cwd, input: "evals.json", out: target }).exitCode).toBe(0);
  expect(connect().result.created?.labeled).toBe(true);
  expect(JSON.parse(readFileSync(file(".agent-lab/setup/label-1.json"), "utf8"))).toEqual({ expected });
});
