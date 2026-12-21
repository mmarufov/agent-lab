import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, it } from "vitest";
import { commandFor } from "../../packages/cli/src/assets";
import { commands, investigationHelp, ticketHelp } from "../../packages/cli/src/help";
import { pair } from "./reliability.fixture";

function invoke(...args: string[]) {
  // Invalid dependencies make any eager HTTP or database setup observable.
  return spawnSync(process.execPath, ["--import", "tsx", "scripts/lab.ts", ...args], {
    env: { ...process.env, LAB_BASE_URL: "invalid", DATABASE_URL: "invalid" },
    encoding: "utf8", timeout: 5000,
  });
}

it("uses only the current known local launcher in follow-up commands", () => {
  expect(commandFor("agent-lab.mjs")).toBe("node ./agent-lab.mjs");
  expect(commandFor(".agent-lab/bin/agent-lab.mjs")).toBe("node .agent-lab/bin/agent-lab.mjs");
  expect(commandFor("packages/cli/dist/agent-lab.mjs")).toBe("node packages/cli/dist/agent-lab.mjs");
  expect(commandFor(".agent-lab\\bin\\agent-lab.mjs")).toBe("node .agent-lab/bin/agent-lab.mjs");
  expect(commandFor("node_modules/.bin/agent-lab")).toBe("./node_modules/.bin/agent-lab");
  for (const entry of ["../private/agent-lab.mjs", "unexpected; echo secret", "/bin/agent-lab"])
    expect(commandFor(entry)).toBe("agent-lab");
});

it("discovers both surfaces without loading a server", () => {
  const result = invoke("--help");
  expect(result.status).toBe(0);
  for (const name of Object.keys({ ...commands, ...ticketHelp, ...investigationHelp })) {
    expect(result.stdout).toContain(name);
  }
  const manifest = JSON.parse(readFileSync("packages/cli/package.json", "utf8"));
  expect(invoke("--version").stdout.trim()).toBe(manifest.version);
});

it.each(["verify", "repair", "replay", "compare", "recover", "migrate", "evaluate", "init", "inspect", "run", "pair"])(
  "offers offline %s help", name => {
    const result = invoke(name, "--help", "--json");
    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout).result.help).toContain(name);
  },
);

it.each([["bogus"], ["pair", "--split"], ["run", "--tool", "bad"], ["migrate", "--force"],
  ["doctor", "--out", "file"], ["pair", "--split", "dev", "--split", "final"]])(
  "rejects bad input to %s without a network request", (...args) => {
    const result = invoke(...args, "--json");
    expect(result.status).toBe(2);
    expect(JSON.parse(result.stdout)).toMatchObject({ version: 1, error: expect.anything() });
    expect(result.stdout).not.toContain("Invalid URL");
  },
);

it("keeps both skill recipes byte-identical", () => {
  const skill = (dir: string) => readFileSync(dir + "/skills/agent-lab/SKILL.md", "utf8");
  expect(skill(".agents")).toBe(skill(".claude"));
});

it("explains the opt-in target and shows model drafts only when the final answer changed", () => {
  expect(invoke("pair", "--help").stdout).toContain('"objective": "reliability"');
  const scratch = process.env.RUNNER_TEMP ||
    (existsSync("../.context/tmp") ? resolve("../.context/tmp") : tmpdir());
  const cwd = mkdtempSync(join(scratch, "reliability-cli-"));
  try {
    const runs = pair();
    for (const { manifest, attempts } of runs) {
      const path = join(cwd, ".agent-lab", manifest.id);
      mkdirSync(join(path, "attempts"), { recursive: true });
      writeFileSync(join(path, "manifest.json"), JSON.stringify(manifest));
      for (const row of attempts)
        writeFileSync(join(path, "attempts", row.caseId + "-" + row.trial + ".json"), JSON.stringify(row));
    }
    const tsx = createRequire(import.meta.url).resolve("tsx");
    const run = (...args: string[]) => {
      const result = spawnSync(process.execPath, ["--import", tsx, resolve("scripts/lab.ts"), ...args],
        { cwd, encoding: "utf8", timeout: 5000 });
      // The synthetic provider records reuse the process fixture's adapter.
      // Their score passes, but cannot authorize promotion.
      expect(result.status, result.stderr).toBe(args[0] === "compare" ? 2 : 0);
      return result.stdout;
    };
    const summary = run("compare", ...runs.map(r => r.manifest.id));
    expect(summary).toContain("LOCAL BASELINE HOLD");
    expect(summary).toContain("Verified gain +20.00% relative");
    expect(summary).toContain("+16.67 to +16.67 percentage points");
    expect(summary).toContain("Limit +10% each");
    expect(summary).toContain("95% savings interval");
    const detail = run("inspect", runs[1].manifest.id, "--case", "case-0");
    expect(detail.match(/Original model answer/g)).toHaveLength(1);
    expect(detail).toContain(JSON.stringify("  L9000 confirmed 0\n"));
    expect(detail).toContain('Answer: "L0001 confirmed 0"');
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

it("keeps the parser and every advertised command in sync", async () => {
  const { grammar, argumentsFor } = await import("../../packages/cli/src/arguments");
  expect(Object.keys(grammar).sort()).toEqual(Object.keys(commands).sort());
  for (const [command, spec] of Object.entries(grammar)) {
    const flags = [...commands[command].usage.matchAll(/--([\w-]+)/g)].map(m => m[1]);
    expect([...new Set(flags)].sort(), command).toEqual([...spec.flags].sort());
    expect(argumentsFor([command, "--help"]).topic).toBe(command);
  }
});
