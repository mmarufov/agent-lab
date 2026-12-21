import { lstatSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { manifestSchema, type Manifest } from "../../contracts/src/experiment";
import { boundedFile } from "./inputs";
import { hash, validateRun } from "./trace";
import { localDirectory } from "./writer";

// Group labels describe a task family, while identical inputs remain exposed
// even across different tasks. Moving a study between operating systems must
// not make a known input fresh.
export function exposures(m: Manifest) {
  return m.cases.flatMap(c => [
    "group:" + hash([m.task, c.group.toLowerCase()]),
    "source:" + hash(c.source.replaceAll("\r\n", "\n")),
  ]);
}

// Call only under withStudyLock. The manifests themselves reserve the entire
// selected split, including unstarted slots of a paused or abandoned series.
// A later development study can consume a holdout, in which case a pending
// final can no longer be resumed or committed. Synthetic demos can be replayed.
export function requireUnseen(m: Manifest) {
  if (m.split !== "final" || m.measurement === "fixture") return;
  const keys = new Set(exposures(m));
  const root = resolve(".agent-lab");
  for (const id of readdirSync(root)) {
    if (!/^exp-[0-9a-f-]{36}$/.test(id)) continue;
    if (id === m.series?.base || id === m.series?.candidate) continue;
    const dir = join(root, id);
    if (!localDirectory(dir)) throw Error("Missing local run directory.");
    const path = join(dir, "manifest.json");
    // A crash may have left a new empty directory before its first manifest.
    if (!lstatSync(path, { throwIfNoEntry: false })) {
      const attempts = join(dir, "attempts");
      if (lstatSync(join(dir, "series.json"), { throwIfNoEntry: false }) ||
          (localDirectory(attempts) && readdirSync(attempts).length))
        throw Error("Missing local run manifest. Cannot check final workload freshness.");
      continue;
    }
    const old = manifestSchema.parse(JSON.parse(boundedFile(path, 128 * 1024 * 1024).toString("utf8")));
    if (old.id !== id) throw Error("Invalid local manifest ID.");
    validateRun({ manifest: old, attempts: [] });
    if (exposures(old).some(key => keys.has(key)))
      throw Error(
        "Final evaluation needs fresh groups and sources. A previous local run already used this workload. " +
          "Keep the evidence and abandon any pending iteration before using new cases.",
      );
  }
}
