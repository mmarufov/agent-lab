import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { beforeEach, afterEach, expect, it } from "vitest";
import { setup } from "../../packages/cli/src/setup";
import { starter } from "../../packages/cli/src/starters";
import { start } from "../../packages/cli/src/start";

const scratch =
  process.env.RUNNER_TEMP || (existsSync("../.context/tmp") ? resolve("../.context/tmp") : tmpdir());
const assets = resolve("packages/cli/src");
let cwd: string;
beforeEach(() => {
  cwd = mkdtempSync(join(scratch, "quickstart-"));
});
afterEach(() => rmSync(cwd, { recursive: true, force: true }));
const file = (name: string) => join(cwd, name);
const write = (name: string, text: string) => writeFileSync(file(name), text);
const read = (name: string) => readFileSync(file(name), "utf8");
const create = (extra: Partial<Parameters<typeof setup>[0]> = {}) =>
  setup({ cwd, assets, repo: true, ...extra });
const cases = JSON.stringify({ task: "Route", cases: [{ input: "I need help", expected: "OTHER" }] });

it.each(["vercel-ai", "openai-agents", "langgraph"])(
  "generates and detects %s without importing untrusted code",
  (sdk) => {
    const root = file("project");
    starter(root, sdk, assets);
    const result = create({
      cwd: root,
      model: "qwen3:latest",
      port: "21123",
      candidate: "candidate.mjs",
      hypothesis: "Change prompt",
      objective: "reliability",
    });
    expect(result.result.created).toMatchObject({ mode: sdk, cases: 3, paired: true, warning: null });
    const config = JSON.parse(read("project/" + result.result.config));
    expect(config).toMatchObject({
      measurement: "provider",
      objective: "reliability",
      settings: { framework: sdk, model: "qwen3:latest", port: 21123, modules: "node_modules" },
    });
    expect(read("project/" + result.result.created!.candidate)).toBe(read("project/candidate.mjs"));
    expect(() => create({ cwd: root, candidate: "candidate.mjs", hypothesis: "Overwrite" })).toThrow(
      /fresh snapshot/,
    );
  },
);

it("requires an observed matching tool result and the right answer together", () => {
  write("agent.mjs", 'import {generateText} from "ai";');
  write("agent-lab.cases.json", JSON.stringify({ ...JSON.parse(cases), requiredTools: ["lookup"] }));
  create({ model: "local" });
  const tool = { name: "lookup", result: "data", sent: "data", error: false };
  const grade = (extra: unknown[]) => {
    const p = spawnSync(process.execPath, [file(".agent-lab/setup/grade.mjs")], {
      encoding: "utf8",
      input: JSON.stringify({
        source: "L0001 message",
        answer: "OTHER",
        labels: { expected: "OTHER" },
        tools: [{ name: "attachment", result: "message", sent: "message" }, ...extra],
      }),
    });
    expect(p.status, p.stderr).toBe(0);
    return JSON.parse(p.stdout);
  };
  for (const extra of [
    [],
    [{ ...tool, error: true }],
    [{ ...tool, sent: null }],
    [{ ...tool, sent: "changed" }],
    [{ ...tool, name: "other" }],
  ]) {
    const result = grade(extra);
    expect(result.correct).toBe(false);
    expect(result.checks).toContainEqual(expect.objectContaining({ name: "answer", pass: true }));
    expect(result.checks).toContainEqual(expect.objectContaining({ name: "tool:lookup", pass: false }));
  }
  expect(grade([tool]).correct).toBe(true);
});

it("fails closed on mislabeled, ambiguous or linked inputs before any model execution", () => {
  write("agent.mjs", "export default s=>s");
  write("fix.mjs", "export default s=>s.trim()");
  symlinkSync(file("fix.mjs"), file("linked.mjs"));
  const change = { candidate: "fix.mjs", hypothesis: "Trim" };
  expect(() => create(change)).toThrow(/independent/);
  write("agent-lab.cases.json", cases);
  expect(() => create({ candidate: "fix.mjs" })).toThrow(/hypothesis/);
  expect(() => create({ ...change, candidate: "linked.mjs" })).toThrow(/regular/);
  expect(() => create({ ...change, candidate: "..\/fix.mjs" })).toThrow(/relative/);
  expect(() => create({ ...change, candidate: "agent.mjs" })).toThrow(/changed/);
  expect(() => create({ objective: "always" })).toThrow(/objective/);
  expect(() => create({ framework: "constructor" })).toThrow(/framework/);
  expect(() => create({ port: "8080" })).toThrow(/port/);
  write("agent.mjs", 'import "ai";import "@openai/agents";');
  expect(() => create()).toThrow(/Multiple/);
  expect(existsSync(file(".agent-lab"))).toBe(false);
});

it("never executes a discovered config, nonlocal code or an unlabeled probe", async () => {
  const check = async () =>
    expect(
      await start({ cwd, assets, repo: true }, () => {
        throw Error("unexpected call");
      }),
    ).toMatchObject({ exitCode: 2, result: { executed: false } });
  write("agent.mjs", "export default s=>s");
  await check();
  write("lab.json", '{"adapter":"untrusted.mjs"}');
  await check();
  rmSync(file("lab.json"));
  write("agent-lab.cases.json", cases);
  write("agent.mjs", 'import "./untrusted.js";');
  expect(await start({ cwd, assets, repo: true, name: "new" }, () => {})).toMatchObject({
    exitCode: 2,
    result: { executed: false },
  });
});

it.each([
  '// import { generateText } from "ai"',
  '/* import("@openai/agents"); import "ai" */',
  'const sample = \'import { Agent } from "@openai/agents"\';',
  'const sample = `from "ai"`;',
  'const sample = /import "ai"/;',
])("ignores non-module text when choosing a runtime %s", example => {
  write("agent.mjs", example + '\nexport default () => "ok";');
  expect(create().result.created).toMatchObject({ mode: "standalone", warning: null });
});

it("uses literal SDK imports, with explicit selection for ambiguous modules", () => {
  write("agent.mjs", 'export default () => import(/* lazy */ "ai")');
  expect(create().result.created?.mode).toBe("vercel-ai");
  write("agent.mjs", 'import "ai"; import "@openai/agents"; export default x => x');
  expect(() => create({name:"ambiguous"})).toThrow(/Multiple SDKs/);
  expect(existsSync(file(".agent-lab/setups/ambiguous"))).toBe(false);
  expect(create({ name:"manual", framework:"standalone" }).result.created)
    .toMatchObject({mode:"standalone",warning:expect.stringContaining("Bundle dependencies")});
});
