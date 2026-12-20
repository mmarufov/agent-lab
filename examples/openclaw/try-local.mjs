// Reproduce the calendar development comparison in a new, private directory.
// This convenience launcher intentionally cannot rerun or promote a final.
import { spawnSync, spawn } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  existsSync,
  openSync,
  closeSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { createServer } from "node:net";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { parseArgs } from "node:util";
import { get, model, digest } from "./recorder.mjs";
import { load } from "./cases/load.mjs";
import { customize, readCustomization } from "./custom.mjs";
const here = import.meta.dirname;
const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    cli: { type: "string" },
    check: { type: "boolean" },
    conflicts: { type: "boolean" },
    base: { type: "string" },
    policy: { type: "string" },
    scenarios: { type: "string" },
    help: { type: "boolean" },
  },
});
if (values.help || positionals.length !== 1) {
  console.log(
    "node try-local.mjs NEW_DIRECTORY [--conflicts | [--base FILE.mjs] --policy FILE.mjs] [--scenarios FILE.json] [--check] [--cli /path/to/agent-lab.mjs]\nInstalls pinned dependencies locally. Requires macOS, Node 24.16+ (24.x), npm, uv and Ollama with the pinned Qwen3 model. --check skips inference. --conflicts tests only the overlap guard. --policy tests your calendar tools against localized.mjs or the file you choose with --base. --scenarios replaces the development requests with your labeled JSON array.",
  );
  process.exit(values.help ? 0 : 2);
}
const root = resolve(positionals[0]);
const cli = values.cli
  ? resolve(values.cli)
  : existsSync(join(here, "agent-lab.mjs"))
    ? join(here, "agent-lab.mjs")
    : resolve(here, "../../packages/cli/dist/agent-lab.mjs");
function run(
  bin,
  args,
  { capture = false, allowDecision = false, env = process.env } = {},
) {
  const result = spawnSync(bin, args, {
    cwd: root,
    env,
    stdio: capture ? ["ignore", "pipe", "inherit"] : "inherit",
    encoding: "utf8",
  });
  if (result.error) throw result.error;
  if (result.status !== 0 && !(allowDecision && [1, 2].includes(result.status)))
    throw Error(bin + " failed");
  return result;
}
async function unusedPort() {
  const sock = createServer();
  sock.listen(0, "127.0.0.1");
  await once(sock, "listening");
  const port = sock.address().port;
  await new Promise((resolve) => sock.close(resolve));
  return port;
}
async function main() {
  const custom = readCustomization(values);
  const [major, minor] = process.versions.node.split(".").map(Number);
  if (process.platform !== "darwin" || major !== 24 || minor < 16)
    throw Error("Use macOS and Node 24.16 or newer in the 24 series.");
  readFileSync(cli);
  load(join(here, "data"), "dev");
  process.umask(0o077);
  mkdirSync(root, { mode: 0o700 });
  for (const f of ["package.json", "package-lock.json", "requirements.txt"])
    copyFileSync(join(here, "runtime", f), join(root, f));
  writeFileSync(join(root, ".gitignore"), "*\n");
  run("uv", ["venv", "--python", "3.12", ".venv"]);
  const python = join(root, ".venv/bin/python");
  run("uv", ["pip", "sync", "--python", python, "requirements.txt"]);
  run("npm", ["ci", "--ignore-scripts", "--no-fund", "--no-audit"]);
  // The upstream launcher completes its own installation on first use. Guest
  // sessions only have read access to the package, so do this before doctor.
  const pkg = join(root, "node_modules", "openclaw");
  const isolated = join(root, "install-home");
  mkdirSync(isolated, { mode: 0o700 });
  const version = run(
    process.execPath,
    [join(pkg, "openclaw.mjs"), "--version"],
    {
      capture: true,
      env: {
        HOME: isolated,
        TMPDIR: isolated,
        PATH: process.env.PATH,
        OPENCLAW_NO_RESPAWN: "1",
        OPENCLAW_DISABLE_BONJOUR: "1",
        OPENCLAW_DISABLE_MDNS: "1",
        OPENCLAW_DISABLE_LAZY_RUNTIME_INSTALL: "1",
      },
    },
  ).stdout.trim();
  if (
    !/^OpenClaw 2026\.12\.16(?:\s|$)/.test(version) ||
    existsSync(join(pkg, ".openclaw-lifecycle-pending")) ||
    existsSync(join(pkg, "dist/openclaw-install-guard"))
  )
    throw Error("OpenClaw installation incomplete. Inspect " + pkg);
  console.log(version);
  const port = await unusedPort(),
    address = "127.0.0.1:" + port;
  const cfg = run(
    process.execPath,
    [
      join(here, "config.mjs"),
      join(here, "data"),
      join(root, "node_modules"),
      python,
      String(port),
      "dev",
      "localized.mjs",
      values.conflicts ? "conflicts.mjs" : "safe.mjs",
    ],
    { capture: true },
  );
  const config = customize(root, JSON.parse(cfg.stdout), custom);
  writeFileSync(
    join(root, "lab.json"),
    JSON.stringify(config, null, 2) + "\n",
    { flag: "wx" },
  );
  if (custom.rows || custom.code)
    console.log(
      "Custom development run •",
      config.cases.length,
      "scenarios •",
      custom.code
        ? (custom.baseFile ?? "localized.mjs") + " → " + custom.policyFile
        : values.conflicts
          ? "conflict guard"
          : "default policy",
    );
  const log = openSync(join(root, "ollama.log"), "wx");
  const serve = spawn("ollama", ["serve"], {
    cwd: root,
    stdio: ["ignore", log, log],
    env: {
      ...process.env,
      OLLAMA_NO_CLOUD: "1",
      OLLAMA_HOST: address,
      OLLAMA_NUM_PARALLEL: "1",
      OLLAMA_CONTEXT_LENGTH: "32768",
      OLLAMA_KEEP_ALIVE: "15m",
      OLLAMA_KV_CACHE_TYPE: "q8_0",
    },
  });
  closeSync(log);
  const stopped = once(serve, "close").catch(() => []);
  const shutdown = () => serve.kill("SIGTERM");
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
  try {
    await once(serve, "spawn");
    const origin = "http://" + address;
    for (let attempt = 0; attempt < 100; attempt++) {
      if (serve.exitCode !== null || attempt === 99)
        throw Error("Ollama startup failed. Inspect ollama.log");
      if (await get(origin, "/api/version").catch(() => null)) break;
      await delay(100);
    }
    const owners = run(
      "/usr/sbin/lsof",
      ["-nP", "-t", "-iTCP@" + address, "-sTCP:LISTEN"],
      { capture: true },
    );
    if (owners.stdout.trim() !== String(serve.pid))
      throw Error("Unexpected server on " + address);
    const tags = await get(origin, "/api/tags");
    if (!tags.models.some((t) => t.name === model && t.digest === digest))
      throw Error(
        "The local Ollama tag " +
          model +
          " must match " +
          digest +
          ". No model was downloaded.",
      );
    run(process.execPath, [cli, "doctor", "--config", "lab.json"]);
    if (values.check) return;
    const warm = await fetch(origin + "/api/generate", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model, stream: false }),
      redirect: "error",
      signal: AbortSignal.timeout(120000),
    });
    if (!warm.ok || !(await warm.json()).done)
      throw Error("Model preload failed");
    const result = run(
      process.execPath,
      [cli, "iterate", "--out", "review.html", "--json", "--jsonl"],
      { capture: true, allowDecision: true },
    );
    writeFileSync(join(root, "iteration.json"), result.stdout);
    const envelope = JSON.parse(result.stdout);
    if (envelope.error) throw Error(envelope.error.message);
    const { decision, warning, out } = envelope.result;
    const { base, candidate } = decision.evidence;
    console.log(decision.action.toUpperCase(), decision.reasons.join(" "));
    if (warning) console.warn(warning);
    run(process.execPath, [
      cli,
      "export",
      base,
      candidate,
      "--out",
      "evidence",
    ]);
    run(process.execPath, [cli, "verify-bundle", "evidence"]);
    if (out) console.log("Open", resolve(root, out));
    if (!decision.evidence.complete || !decision.evidence.measured)
      throw Error(
        "No measured comparison. Inspect iteration.json and the private attempt logs in " +
          join(root, ".agent-lab"),
      );
    process.exitCode = result.status;
  } finally {
    shutdown();
    const timer = setTimeout(() => serve.kill("SIGKILL"), 5000);
    await stopped;
    clearTimeout(timer);
  }
}
main().catch((err) => {
  console.error(err.message);
  process.exitCode = 2;
});
