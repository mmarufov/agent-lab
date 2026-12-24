import { execFileSync, spawnSync } from "node:child_process";
import {
  appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync,
  symlinkSync, writeFileSync,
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
  expect(created.text).toContain("pnpm 12.10.1");
  expect(existsSync(join(project, "runtime/package-lock.json"))).toBe(false);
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

function prepare(audit: string, status = 0, version = "12.10.1") {
  mkdirSync(study);
  writeFileSync(join(root, "pnpm"), `#!/bin/sh
echo "$*" >> steps
case "$1" in
  --version) echo '${version}' ;;
  audit) echo '${audit}'; exit ${status} ;;
  install) exit 1 ;;
esac
`, { mode: 0o700 });
  const result = spawnSync(process.execPath, ["--input-type=module", "--eval",
    `import { installOpenClaw } from "./runtime.mjs";
     try { installOpenClaw(process.argv[1], { PATH: process.env.PATH }); }
     catch (e) { console.error(e.message); process.exitCode = 2; }`, study], {
    cwd: project, encoding: "utf8", env: { PATH: root },
  });
  expect(result.status).toBe(2);
  const log = join(study, "steps");
  return { error: result.stderr, steps: existsSync(log) ? readFileSync(log, "utf8") : "" };
}

const clean = {
  advisories: {},
  metadata: {
    totalDependencies: 421,
    vulnerabilities: { info: 0, low: 0, moderate: 0, high: 0, critical: 0 },
  },
};

it("refuses runtime drift before invoking a package manager", () => {
  appendFileSync(join(project, "runtime/pnpm-workspace.yaml"), "\n# changed\n");
  const { error, steps } = prepare(JSON.stringify(clean));
  expect(error).toMatch(/Changed runtime\/pnpm-workspace.yaml/);
  expect(steps).toBe("");
});

it("refuses linked runtime inputs even with identical bytes", () => {
  const lock = join(project, "runtime/pnpm-lock.yaml");
  rmSync(lock);
  symlinkSync(resolve("examples/openclaw/runtime/pnpm-lock.yaml"), lock);
  const { error, steps } = prepare(JSON.stringify(clean));
  expect(error).toMatch(/regular/);
  expect(steps).toBe("");
});

it("requires the reviewed pnpm version", () => {
  const { error, steps } = prepare(JSON.stringify(clean), 0, "11.0.0");
  expect(error).toMatch(/pnpm 12.10.1/);
  expect(steps).toBe("--version\n");
});

it.each([
  ["offline", "", 1],
  ["failed command", JSON.stringify(clean), 1],
  ["malformed", "not json", 0],
  ["incomplete", "{}", 0],
  ["partial graph", JSON.stringify({ ...clean, metadata: { ...clean.metadata, totalDependencies: 1 } }), 0],
  ["invalid advisory list", JSON.stringify({ ...clean, advisories: [] }), 0],
  ["advisory", JSON.stringify({ ...clean, advisories: { example: {} } }), 0],
  ["low severity", JSON.stringify({ ...clean, metadata: { ...clean.metadata,
    vulnerabilities: { ...clean.metadata.vulnerabilities, low: 1 } } }), 0],
] as const)("blocks installation for a %s audit", (_reason, report, status) => {
  const { error, steps } = prepare(report, status);
  expect(error).toMatch(/audit.*Nothing installed.*demo --framework openclaw/);
  expect(steps).toContain("audit --json --audit-level=info");
  expect(steps).not.toContain("install");
});

it("only starts a frozen, scripts-off install after a clean audit", () => {
  const { error, steps } = prepare(JSON.stringify(clean));
  expect(steps).toMatch(/^--version\naudit .*\ninstall --frozen-lockfile --ignore-scripts --ignore-pnpmfile --no-trust-lockfile /);
  expect(error).toMatch(/Frozen OpenClaw install failed/);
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
    "tools.mjs", "prefetch.mjs", "runtime.mjs", "runtime/package.json", "runtime/pnpm-workspace.yaml",
    "runtime/pnpm-lock.yaml", "runtime/requirements.txt"])
    expect(paths).toContain(join(project, file));
  expect(inspect(project, host.digest).result.host.authorized).toBe(true);
  appendFileSync(join(project, "service.mjs"), '\nthrow Error("should never run in doctor");\n');
  const changed = inspect(project, host.digest).result.host;
  expect(changed.digest).not.toBe(host.digest);
  expect(changed.authorized).toBe(false);
}, 60000);
