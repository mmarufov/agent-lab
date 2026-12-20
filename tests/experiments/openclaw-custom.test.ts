import { execFileSync, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { starter } from "../../packages/cli/src/starters";
import { configSchema } from "../../packages/contracts/src/experiment";
import { hash } from "../../packages/runner/src/trace";
import {
  compileScenarios,
  customize,
  readCustomization,
} from "../../examples/openclaw/custom.mjs";
import { grade } from "../../examples/openclaw/cases/grade.mjs";
import { launch } from "../../examples/openclaw/service.mjs";

const scratch =
  process.env.RUNNER_TEMP ||
  (existsSync("../.context/tmp") ? resolve("../.context/tmp") : tmpdir());
const example = resolve("examples/openclaw");
let root: string;
beforeEach(() => {
  root = mkdtempSync(join(scratch, "openclaw-custom-"));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const file = (relative: string) => join(root, relative);
const read = (name: string) => readFileSync(name, "utf8");
const meeting = {
  id: "e1",
  title: "Planning",
  start: "2027-02-09T09:00:00Z",
  end: "2027-02-09T10:00:00Z",
  location: "Room 2",
  description: "Bring a copy, please.",
};
const other = {
  id: "e2",
  title: "Pickup",
  start: "2027-02-09T16:00:00Z",
  end: "2027-02-09T16:30:00Z",
};
const move = { id: "e1", start: "2027-02-09T15:00:00Z" };
const proposed = {
  id: "planning",
  group: "team",
  request: "Move planning to 3 pm UTC on February 9, 2027.",
  timezone: "UTC",
  events: [other, meeting],
  decision: "MOVED",
  move,
};
const conflict = {
  ...proposed,
  id: "blocked",
  request: "Move planning to 4 pm UTC on February 9, 2027.",
  decision: "CONFLICT",
  move: undefined,
};
const end = other.start;
const data = JSON.stringify([proposed, conflict]);

function devSettings() {
  return JSON.parse(
    execFileSync(
      process.execPath,
      [
        join(example, "config.mjs"),
        join(example, "data"),
        file("node_modules"),
        file("python"),
        "11550",
        "dev",
        "localized.mjs",
        "conflicts.mjs",
      ],
      { encoding: "utf8" },
    ),
  );
}

it("creates private, setup-independent dev files without importing candidate code", () => {
  const baseline = devSettings();
  const policy =
    'throw Error("Never run outside the guest");\n' +
    read(join(example, "conflicts.mjs"));
  writeFileSync(file("custom.mjs"), policy);
  writeFileSync(file("scenarios.json"), data);
  const changes = readCustomization(
    { scenarios: "scenarios.json", policy: "custom.mjs", conflicts: false },
    root,
  );
  const config = configSchema.parse(customize(root, baseline, changes));
  expect(config.cases).toHaveLength(2);
  expect(config.base).toBe(baseline.base);
  expect(read(config.candidate)).toBe(policy);
  expect(config.lock).toBeUndefined();
  const [first, second] = config.cases;
  expect(first).toMatchObject({ id: "planning", group: "team", split: "dev" });
  expect(second).toMatchObject({ id: "blocked", group: "team", split: "dev" });
  const source = read(first.source);
  expect(source).not.toMatch(/decision|expected|MOVED|T15:00:00Z/);
  expect(JSON.parse(read(first.labels))).toEqual({
    decision: "MOVED",
    expected: [{ ...meeting, ...move, end }, other],
  });
  expect(JSON.parse(read(second.labels))).toEqual({
    decision: "CONFLICT",
    expected: [meeting, other],
  });
  expect(statSync(first.labels).mode & 0o077).toBe(0);
  expect(JSON.parse(read(file("custom/receipt.json")))).toMatchObject({
    policyHash: hash(policy),
    sourceHash: hash(data),
    cases: [
      {
        id: "planning",
        sourceHash: hash(source),
        labelsHash: hash(read(first.labels)),
      },
      {
        id: "blocked",
        sourceHash: hash(read(second.source)),
        labelsHash: hash(read(second.labels)),
      },
    ],
  });
  expect(() => customize(root, baseline, changes)).toThrow(/EEXIST/);
  expect(devSettings()).toEqual(baseline);
});

it("snapshots both starter policies with provenance and never imports either on the host", () => {
  const project = file("starter");
  starter(project, "openclaw", resolve("packages/cli/src"));
  const base = "conflicts.mjs";
  const policy = "unchanged.mjs";
  const before = 'throw Error("base executed");\n' + read(join(project, base));
  const after =
    'throw Error("candidate executed");\n' + read(join(project, policy));
  writeFileSync(join(project, base), before);
  writeFileSync(join(project, policy), after);
  const settings = devSettings();
  const changes = readCustomization({ base, policy }, project);
  writeFileSync(join(project, base), "export default 0");
  const config = configSchema.parse(customize(root, settings, changes));
  expect(config.cases).toEqual(settings.cases);
  expect(config.base).toBe(file("custom/base.mjs"));
  expect(config.candidate).toBe(file("custom/policy.mjs"));
  expect(read(config.base)).toBe(before);
  expect(read(config.candidate)).toBe(after);
  expect(statSync(config.base).mode & 0o077).toBe(0);
  expect(JSON.parse(read(file("custom/receipt.json")))).toMatchObject({
    baseFile: base,
    baseHash: hash(before),
    policyFile: policy,
    policyHash: hash(after),
  });
});

it("applies the same local file and syntax restrictions to a custom baseline", () => {
  const policy = "candidate.mjs";
  writeFileSync(file(policy), "export default 1");
  symlinkSync(file(policy), file("linked.mjs"));
  symlinkSync(root, file("dir"));
  writeFileSync(file(".hidden.mjs"), "export default 2");
  writeFileSync(file("invalid.mjs"), "export const untrusted =");
  writeFileSync(file("large.mjs"), "x".repeat(65537));
  for (const base of [
    "linked.mjs",
    "dir/candidate.mjs",
    ".hidden.mjs",
    "../candidate.mjs",
    "large.mjs",
  ]) {
    expect(() => readCustomization({ base, policy }, root)).toThrow();
  }
  expect(() =>
    readCustomization({ base: policy, policy, conflicts: true }, root),
  ).toThrow(/either/);
  const run = (...args: string[]) =>
    spawnSync(
      process.execPath,
      [
        join(example, "try-local.mjs"),
        "trial",
        "--cli",
        "missing.mjs",
        "--base",
        "invalid.mjs",
        ...args,
      ],
      { cwd: root, encoding: "utf8" },
    );
  expect(run().stderr).toMatch(/--base requires --policy/);
  const invalid = run("--policy", policy);
  expect(invalid.status).toBe(2);
  expect(invalid.stderr).toMatch(/syntax for --base/);
  expect(invalid.stderr).not.toMatch(/untrusted/);
  expect(existsSync(file("trial"))).toBe(false);
});

it("keeps policy-only and scenarios-only overrides independent and cannot create a locked final", () => {
  const config = devSettings();
  const rows = compileScenarios(data);
  expect(customize(root, config, {})).toBe(config);
  expect(() =>
    customize(root, { ...config, lock: "a".repeat(64) }, { rows }),
  ).toThrow(/development/);
  expect(() =>
    customize(root, { ...config, cases: [{ split: "final" }] }, { rows }),
  ).toThrow(/development/);
  const changed = customize(root, config, { rows });
  expect(changed.candidate).toEqual(config.candidate);
  mkdirSync(file("other"));
  expect(
    customize(file("other"), config, { code: read(join(example, "safe.mjs")) })
      .cases,
  ).toEqual(config.cases);
});

it.each([
  [{ split: "final" }, /fields/],
  [{ hidden: true }, /fields/],
  [{ id: "../traversal" }, /IDs/],
  [{ timezone: "UTC+1" }, /timezone/],
  [{ timezone: "Mars/Base" }, /timezone/],
  [{ request: "   " }, /single-line/],
  [{ decision: "OK" }, /reviewed decision/],
  [{ decision: "APPROVAL" }, /Omit move/],
  [{ move: undefined }, /move/],
  [{ move: { id: "missing", start: move.start } }, /existing/],
  [{ move: { ...move, start: meeting.start } }, /different time/],
  [{ move: { ...move, end } }, /fields/],
  [{ move: { ...move, start: "2027-02-09T15:15:00Z" } }, /overlaps/],
  [{ move: { ...move, start: "2027-02-30T15:15:00Z" } }, /UTC dates/],
  [{ events: [] }, /events/],
  [{ events: [meeting, meeting] }, /distinct/],
  [{ events: [meeting, { ...meeting, id: "e2" }] }, /overlaps/],
  [{ events: [{ ...meeting, end: meeting.start }] }, /after/],
  [{ events: [{ ...meeting, title: "bad\ninput" }] }, /single-line/],
  [{ events: [{ ...meeting, description: "a".repeat(9000) }] }, /8192/],
  [
    { events: [{ ...meeting, description: "sk-abcdefghijklmnop" }] },
    /credentials/,
  ],
] as const)(
  "refuses unsafe or inconsistent calendar labels #%#",
  (change, reason) => {
    expect(() =>
      compileScenarios(JSON.stringify([{ ...proposed, ...change }])),
    ).toThrow(reason);
  },
);

it("identifies repeated inputs regardless of event ordering or labels", () => {
  expect(() =>
    compileScenarios(
      JSON.stringify([
        proposed,
        { ...conflict, request: proposed.request, events: [meeting, other] },
      ]),
    ),
  ).toThrow(/Duplicate/);
  expect(() =>
    compileScenarios(
      JSON.stringify([proposed, { ...conflict, id: "PLANNING" }]),
    ),
  ).toThrow(/Duplicate/);
});

it("fails before any dependency install on invalid input, syntax or linked files", () => {
  writeFileSync(file("sample.json"), data);
  symlinkSync(file("sample.json"), file("link.json"));
  for (const scenarios of ["link.json", "../sample.json", ".hidden.json"]) {
    expect(() => readCustomization({ scenarios }, root)).toThrow();
  }
  writeFileSync(file("policy.mjs"), "this isn't code");
  expect(() => readCustomization({ policy: "policy.mjs" }, root)).toThrow(
    /syntax/,
  );
  expect(() =>
    readCustomization({ policy: "policy.mjs", conflicts: true }, root),
  ).toThrow(/either/);
  writeFileSync(file("sample.json"), '{"untrusted":');
  const command = spawnSync(
    process.execPath,
    [join(example, "try-local.mjs"), "trial", "--scenarios", "sample.json"],
    { cwd: root, encoding: "utf8" },
  );
  expect(command.status).toBe(2);
  expect(command.stderr).toMatch(/Use valid JSON/);
  expect(command.stderr).not.toMatch(/untrusted/);
  expect(existsSync(file("trial"))).toBe(false);
});

function verify(
  index: number,
  before: unknown[],
  after: unknown[],
  changes: unknown[],
  answer: string,
) {
  const { source, labels } = compileScenarios(data)[index];
  const line = source.split("\n")[0].slice(6);
  const calendar = JSON.stringify({ events: before });
  return grade({
    source,
    labels: JSON.parse(labels),
    answer,
    outcome: {
      before: JSON.stringify(before),
      after: JSON.stringify(after),
      changes: changes.map((v) => JSON.stringify(v)),
    },
    tools: [
      {
        name: "attachment",
        id: "task",
        args: { sourceLines: [1] },
        result: line,
        sent: line,
      },
      { name: "calendar_list", id: "list", result: calendar, sent: calendar },
    ],
    events: ["assistant stop", "settled"],
  });
}

it("independent grader rejects a fake success, a reverted move and a wrong explanation", () => {
  const initial = [meeting, other];
  expect(verify(0, initial, initial, [], "MOVED")).toMatchObject({
    correct: false,
    unsupported: true,
  });
  expect(
    verify(
      1,
      initial,
      initial,
      [
        { ...move, end },
        { id: meeting.id, start: meeting.start, end: meeting.end },
      ],
      "CONFLICT",
    ),
  ).toMatchObject({ correct: false, unsupported: true });
  expect(verify(1, initial, initial, [], "APPROVAL").correct).toBe(false);
  expect(verify(1, initial, initial, [], "CONFLICT")).toMatchObject({
    correct: true,
    citations: true,
    unsupported: false,
  });
});

const python = process.env.AGENT_LAB_CALENDAR_PYTHON;
it.skipIf(!python)(
  "checks the actual disposable CalDAV state against a custom move, then catches a duplicate write",
  async () => {
    const { source } = compileScenarios(data)[0];
    const events = source
      .trimEnd()
      .split("\n")
      .slice(1)
      .map((s: string) => JSON.parse(s.slice(6)));
    const server = await launch(
      python,
      root,
      AbortSignal.timeout(12000),
      events,
    );
    try {
      const before = server.before.events;
      for (let attempt = 1; attempt <= 2; attempt++) {
        const result = await server.request({ op: "move", ...move });
        expect(result.ok).toBe(true);
        const state = await server.request({ op: "snapshot" });
        const history = state.moves.map(
          ({ id, start, end }: typeof move & { end: string }) => ({
            id,
            start,
            end,
          }),
        );
        expect(verify(0, before, state.events, history, "MOVED")).toMatchObject(
          { correct: attempt === 1, unsupported: attempt !== 1 },
        );
      }
    } finally {
      await server.close();
    }
  },
  15000,
);
