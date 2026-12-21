import { randomUUID } from "node:crypto";
import { lstatSync, mkdirSync, readdirSync, unlinkSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { hash } from "./trace";

// Check each level before creating or reading its children. A symlink in a
// checkout must not redirect raw logs or evidence outside the study.
export function localDirectory(path: string) {
  const info = lstatSync(path, { throwIfNoEntry: false });
  if (info && !info.isDirectory()) throw Error("Expected a local directory without links in .agent-lab.");
  return Boolean(info);
}

export function ensureStore() {
  const root = resolve(".agent-lab");
  if (!localDirectory(root)) mkdirSync(root, { mode: 0o700, recursive: true });
  if (!localDirectory(root)) throw Error("Cannot create the local study directory.");
  ensureIgnored(root);
}

export function ensureIgnored(dir: string) {
  const ignore = join(dir, ".gitignore");
  try {
    writeFileSync(ignore, "*\n", { mode: 0o600, flag: "wx" });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST" || !lstatSync(ignore).isFile())
      throw Error("Could not protect local study files. Review the study's .gitignore.");
  }
}

class WriterBusy extends Error {}

// The lock covers only manifest registration and the final decision's
// freshness check + receipt. Never hold it across adapter execution or
// scoring. A collision with another short publication should be transparent.
export async function withStudyLock(save: () => void) {
  const deadline = performance.now() + 5_000;
  let unlock;
  for (;;) {
    try {
      unlock = claimDirectory(resolve(".agent-lab"), "Registration");
      break;
    } catch (error) {
      if (!(error instanceof WriterBusy) || performance.now() >= deadline) throw error;
      await delay(10 + Math.floor(Math.random() * 20));
    }
  }
  try {
    save();
  } finally {
    unlock();
  }
}

// Publish a unique owner before checking peers. Concurrent contenders can
// both back off, but cannot both enter. Never remove another writer's file.
// A crash leaves a marker whose PID is no longer live on this host.
export function claimDirectory(dir: string, operation: "Iteration" | "Run" | "Registration") {
  if (!lstatSync(dir).isDirectory()) throw Error("Expected a real local directory.");
  const host = hash(hostname());
  const claim = "writer-" + host + "-" + process.pid + "-" + randomUUID() + ".tmp";
  const path = join(dir, claim);
  writeFileSync(path, "", { mode: 0o600, flag: "wx" });
  const release = () => unlinkSync(path);
  try {
    for (const file of readdirSync(dir)) {
      if (file === claim) continue;
      const match = /^writer-([0-9a-f]{64})-([1-9]\d*)-[0-9a-f-]{36}\.tmp$/.exec(file);
      if (!match) continue;
      if (match[1] !== host)
        throw Error(
          "Check the unfinished collection on its original machine before resuming.",
        );
      try {
        process.kill(Number(match[2]), 0);
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === "ESRCH") continue;
        throw err;
      }
      throw new WriterBusy(
        operation + " active in process " +
          match[2] +
          ". Wait for it to stop before retrying.",
      );
    }
    return release;
  } catch (err) {
    release();
    throw err;
  }
}
