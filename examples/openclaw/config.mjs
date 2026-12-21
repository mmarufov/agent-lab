import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { load } from "./cases/load.mjs";
const [
  directory,
  modules,
  python,
  port,
  split = "dev",
  base = "baseline.mjs",
  candidate = base,
  trials = "1",
  lock,
] = process.argv.slice(2);
const path = (name) => resolve(import.meta.dirname, name);
if (!port)
  throw Error(
    "Usage: node config.mjs CASE_DIRECTORY MODULES PYTHON PORT [SPLIT BASE CANDIDATE TRIALS LOCK]",
  );
console.log(
  JSON.stringify(
    {
      version: 1,
      task: readFileSync(path("cases/task.txt"), "utf8").trim(),
      measurement: "provider",
      objective: "reliability",
      base: path(base),
      candidate: path(candidate),
      adapter: path("adapter.mjs"),
      verifier: path("cases/grade.mjs"),
      hostFiles: [
        "config.mjs", "try-local.mjs", "cases/load.mjs", "custom.mjs",
        "recorder.mjs", "session.mjs", "service.mjs", "calendar.py",
        "tools.mjs", "prefetch.mjs", "runtime/package.json",
        "runtime/package-lock.json", "runtime/requirements.txt",
      ].map(path),
      settings: {
        modules: resolve(modules),
        python: resolve(python),
        port: Number(port),
      },
      seed: 42,
      timeoutMs: 115000,
      trials: Number(trials),
      hypothesis:
        "Calendar-aware tools improve exact scheduling with no new wrong writes, lost successes, or material cost increase.",
      cases: load(directory, split),
      ...(lock && { lock }),
    },
    null,
    2,
  ),
);
