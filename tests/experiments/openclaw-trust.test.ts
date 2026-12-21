import { execFileSync, spawnSync } from "node:child_process";
import {
  appendFileSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { starter } from "../../packages/cli/src/starters";

const scratch = process.env.RUNNER_TEMP ||
  (existsSync("../.context/tmp") ? resolve("../.context/tmp") : tmpdir());
const tsx = createRequire(import.meta.url).resolve("tsx");
let root: string, project: string, study: string;
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(scratch, "openclaw trust ")));
  project = join(root, "calendar");
  study = join(root, "study");
  const created = starter(project, "openclaw", resolve("packages/cli/src"));
  expect(created.result.command).toContain("--allow-local-runtime");
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

it("requires separate install consent even for --check and an inherited digest", () => {
  for (const args of [[], ["--check"]]) {
    const p = spawnSync(process.execPath, [join(project, "try-local.mjs"), study, ...args], {
      cwd: project,
      env: { PATH: "", AGENT_LAB_TRUST_DIGEST: "1".repeat(64) },
      encoding: "utf8",
    });
    expect(p.status).toBe(2);
    expect(p.stderr).toContain("--allow-local-runtime");
    expect(existsSync(study)).toBe(false);
  }
});

it("scopes OpenClaw inputs to the reviewed starter and pins helper changes without executing them", () => {
  mkdirSync(study);
  const config = execFileSync(process.execPath, [
    join(project, "config.mjs"), join(project, "data"), join(study, "node_modules"),
    join(study, "python"), "11550", "dev", "localized.mjs", "conflicts.mjs",
  ], { cwd: study, encoding: "utf8" });
  writeFileSync(join(study, "lab.json"), config);
  const inspect = (inputRoot?: string, digest?: string) => {
    const p = spawnSync(process.execPath, [
      "--import", tsx, resolve("packages/cli/src/checkout.ts"), "doctor", "--config", "lab.json", "--json",
    ], {
      cwd: study,
      encoding: "utf8",
      timeout: 15000,
      env: { PATH: process.env.PATH, AGENT_LAB_INPUT_ROOT: inputRoot, AGENT_LAB_TRUST_DIGEST: digest },
    });
    expect(p.status, p.stderr + p.stdout).toBe(inputRoot ? 0 : 2);
    return JSON.parse(p.stdout);
  };
  expect(inspect().error.message).toMatch(/outside/);
  const { result } = inspect(project);
  expect(result).toMatchObject({
    static: true, split: "dev", attemptsPerArm: 8, host: { kind: "custom", authorized: false },
  });
  const { host } = result;
  const paths = host.files.map((file: { path: string }) => file.path);
  for (const file of ["adapter.mjs", "cases/grade.mjs", "service.mjs", "calendar.py",
    "tools.mjs", "prefetch.mjs", "runtime/package-lock.json", "runtime/requirements.txt"])
    expect(paths).toContain(join(project, file));
  expect(inspect(project, host.digest).result.host.authorized).toBe(true);
  appendFileSync(join(project, "service.mjs"), '\nthrow Error("should never run in doctor");\n');
  const changed = inspect(project, host.digest).result.host;
  expect(changed.digest).not.toBe(host.digest);
  expect(changed.authorized).toBe(false);
}, 60000);
