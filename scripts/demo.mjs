import { spawnSync } from "node:child_process";
import { lstatSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import lock from "../packages/cli/package-lock.json" with { type: "json" };

const root = resolve(import.meta.dirname, "..");
const cli = resolve(root, "packages/cli");
const exists = path => lstatSync(path, { throwIfNoEntry: false }) !== undefined;

function stop(message) {
  console.error(message);
  process.exit(1);
}

function node(args, cwd = root) {
  const result = spawnSync(process.execPath, args, { cwd, stdio: "inherit" });
  if (result.error) stop("Could not start Node.js.");
  if (result.status !== 0) process.exit(result.status ?? 1);
}

if (!process.versions.node.startsWith("24.")) stop("This demo requires Node.js 24.");
if (process.argv.length > 2) stop("Use npm run demo without arguments to replay the recorded example.");

// npm ci clears node_modules. Preserve existing installs, including pnpm links.
if (!exists(resolve(cli, "node_modules"))) {
  const npm = process.env.npm_execpath;
  if (!npm || !process.env.npm_config_user_agent?.startsWith("npm/")) {
    stop("Use npm run demo to install the CLI build tools.");
  }
  node([npm, "ci", "--prefix", "packages/cli", "--ignore-scripts", "--no-audit", "--no-fund",
    "--include=dev", "--include=optional"]);
}
for (const name of Object.keys(lock.packages[""].devDependencies)) {
  const entry = "node_modules/" + name;
  let version;
  try {
    version = JSON.parse(readFileSync(resolve(cli, entry, "package.json"), "utf8")).version;
  } catch {
    // An incomplete install must not trigger a destructive reinstall.
  }
  if (version !== lock.packages[entry].version) {
    stop("The existing CLI dependencies do not match the lockfile. Try npm run demo in a fresh checkout.");
  }
}

node(["build.mjs"], cli);
let report = "demo.html";
for (let n = 2; exists(resolve(root, report)); n++) report = `demo-${n}.html`;
node(["packages/cli/dist/agent-lab.mjs", "demo", "--framework", "vercel-ai", "--out", report]);
