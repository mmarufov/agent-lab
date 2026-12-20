// Retry only a compressed no-op, in a fresh home and working directory.
// The trusted host reads actual output bytes and never receives answer keys.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, renameSync } from "node:fs";
import { join } from "node:path";
import { doctor as check, inputs, invoke as edit } from "./edit-adapter.mjs";

const read = (name) => readFileSync(new URL(name, import.meta.url), "utf8");
const sha = (text) => createHash("sha256").update(text).digest("hex");

export async function doctor(root, settings, base) {
  if (base !== read("baseline.py")) throw Error("Restore baseline.py.");
  return JSON.stringify({
    ...JSON.parse(await check(root, settings, base)),
    mode: "Whole-file edit, retry an unchanged target once after compaction",
    edit: sha(read("edit-adapter.mjs")),
  });
}

export function needsRetry(first, source) {
  const { original, before } = inputs(source);
  return first.events.at(-2) === "assistant stop" &&
    first.tools[0].sent !== original && first.answer === before;
}

export function billed(first, last) {
  const usage = {};
  for (const key of Object.keys(first.usage))
    usage[key] = first.usage[key] + last.usage[key];
  return {
    ...last,
    usage,
    calls: first.calls + last.calls,
    retry: { reason: "unchanged", target: "constraints.txt", first, lastUsage: last.usage },
  };
}

export async function invoke(args) {
  const first = await edit(args);
  if (!needsRetry(first, args.source)) return first;
  // The recorder and sandbox loggers share these fixed names. Move the
  // originals out of the way before issuing the second request.
  const subdir = (parent, name) => {
    const path = join(parent, name);
    mkdirSync(path, { mode: 0o700 });
    return path;
  };
  const original = subdir(args.raw, "first");
  for (const file of ["provider.json", "disk.json", "events.jsonl", "stderr",
    "filter-events.jsonl", "filter-stderr"])
    renameSync(join(args.raw, file), join(original, file));
  const last = await edit({
    ...args,
    variant: "base",
    code: read("baseline.py"),
    cwd: subdir(args.cwd, "retry"),
    home: subdir(args.home, "retry"),
  });
  return billed(first, last);
}
