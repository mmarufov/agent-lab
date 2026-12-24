import { spawnSync } from "node:child_process";
import { lstatSync, writeFileSync } from "node:fs";
import { extname, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { readLocal } from "./custom.mjs";
import { sha } from "./recorder.mjs";

// The host review digest is computed later. Check these inputs before giving
// a package manager access to them, including the overrides that remove npm.
const pins = {
  "package.json": "da7c7140d09721c26a7e788ce8493e9ba2c42303996a9f797a6d54a6c63d1720",
  "pnpm-workspace.yaml": "39dda197eb8aa5dde93a6d86a917c713dfba203cb3692a77c572329d4f597d33",
  "pnpm-lock.yaml": "13a299eea0900896d414599fd26d18f50b70864c4ac62d8d0e2fb6481ec101d7",
  "requirements.txt": "208e834fa5326ee7e02ac33d1a7cb4ad34c97d954c094b682e4868e1de10d72a",
};
export const runtimeFiles = Object.keys(pins).map((name) => "runtime/" + name);

// pnpm 12.10.1 counts the full lock, including optional dependencies. Reject a
// partial report even if the registry returns no matching advisories.
const auditedDependencies = 421;
const clean = { info: 0, low: 0, moderate: 0, high: 0, critical: 0 };

export function installOpenClaw(root, environment) {
  for (const [name, hash] of Object.entries(pins)) {
    const data = readLocal(import.meta.dirname, "runtime/" + name, extname(name), 1024 * 1024);
    if (sha(data) !== hash)
      throw Error("Changed runtime/" + name + ". Generate a fresh OpenClaw starter. Nothing installed.");
    writeFileSync(join(root, name), data, { flag: "wx", mode: 0o600 });
  }

  const options = {
    cwd: root,
    env: {
      ...environment,
      CI: "true",
      COREPACK_ENABLE_NETWORK: "0",
      XDG_CONFIG_HOME: join(root, "pnpm-config"),
    },
    encoding: "utf8",
    timeout: 60000,
  };
  const version = spawnSync("pnpm", ["--version"], options);
  if (version.status !== 0 || version.stdout.trim() !== "12.10.1")
    throw Error("Put pnpm 12.10.1 on PATH and retry in a new directory. Nothing installed.");

  const registry = ["--userconfig=/dev/null", "--registry=https://registry.npmjs.org/"];
  const audit = spawnSync("pnpm", ["audit", "--json", "--audit-level=info", ...registry], options);
  let report;
  try {
    report = JSON.parse(audit.stdout);
  } catch {
    // Missing or non-JSON output cannot authorize an installation.
  }
  if (
    audit.status !== 0 ||
    !isDeepStrictEqual(report?.advisories, {}) ||
    report.metadata?.totalDependencies !== auditedDependencies ||
    !isDeepStrictEqual(report.metadata.vulnerabilities, clean)
  )
    throw Error(
      "OpenClaw dependency audit failed or could not be verified. Nothing installed. " +
      "Inspect pnpm audit in the new directory. Use a reviewed starter with a clean audit, " +
      "or replay offline with agent-lab demo --framework openclaw.",
    );

  const install = spawnSync(
    "pnpm",
    ["install", "--frozen-lockfile", "--ignore-scripts", "--ignore-pnpmfile", "--no-trust-lockfile", ...registry],
    { ...options, stdio: "inherit", timeout: 0 },
  );
  if (install.status !== 0)
    throw Error("Frozen OpenClaw install failed. Check pnpm output and retry in a new directory.");

  const modules = join(root, "node_modules");
  const pkg = join(modules, "openclaw");
  const stat = (path) => lstatSync(path, { throwIfNoEntry: false });
  if (
    !stat(modules)?.isDirectory() || !stat(pkg)?.isDirectory() ||
    !stat(join(pkg, "openclaw.mjs"))?.isFile() ||
    stat(join(modules, "npm")) || stat(join(pkg, "node_modules/npm"))
  )
    throw Error("Unexpected OpenClaw installation layout. Refusing to start the runtime.");
  return pkg;
}
