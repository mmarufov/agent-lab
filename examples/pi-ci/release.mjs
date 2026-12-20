// Independent of the encrypted cache. Reconstruct the exact v1 freeze payload
// from the host-only files written by lock.mjs and prepare.mjs.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { hash } from "./prepare.mjs";

function requireMatch(condition, message) {
  if (!condition) throw Error("Final release mismatch: " + message);
}

export function verifyRelease(root, { candidate, manifest }) {
  const read = (path) => readFileSync(join(root, path), "utf8");
  const json = (path) => JSON.parse(read(path));
  const receipt = json("receipt.json");
  const { grader, task, dev, holdout } = receipt;
  const release = json("release.json");
  const local = (name) => readFileSync(new URL(name, import.meta.url));
  requireMatch(
    /^[a-f0-9]{64}$/.test(candidate) && candidate === release.proposal,
    "candidate lock",
  );
  requireMatch(holdout === release.holdout, "release commitment");
  requireMatch(hash(local("./grade.mjs")) === grader, "verifier");
  requireMatch(hash(local("./task.txt").toString().trim()) === task, "task");
  const index = json("final.json");
  requireMatch(
    Array.isArray(index) &&
      index.length > 0 &&
      new Set(index.map((t) => t.id)).size === index.length,
    "case set",
  );
  if (manifest) {
    requireMatch(
      manifest.split === "final" && manifest.cases.length === index.length,
      "manifest case set",
    );
    requireMatch(
      hash(manifest.task) === task && manifest.verifier === grader,
      "manifest task or verifier",
    );
  }
  const cases = index.map(
    ({ id, group, split, source: path, labels: file }, i) => {
      requireMatch(
        /^[a-z0-9-]+$/.test(id) &&
          split === "final" &&
          path === "final/" + id + ".log" &&
          file === "final/" + id + ".json",
        "case paths",
      );
      const source = read(path);
      const provenance = json("final/" + id + ".meta.json");
      const text = read(file);
      const labels = JSON.parse(text);
      requireMatch(
        text === JSON.stringify(labels, null, 2) + "\n",
        "rubric encoding",
      );
      const sourceHash = hash(source);
      requireMatch(provenance.sourceHash === sourceHash, "source digest");
      if (manifest) {
        const entry = manifest.cases[i];
        requireMatch(
          entry.id === id &&
            entry.group === group &&
            entry.source === source &&
            entry.sourceHash === sourceHash &&
            entry.labelsHash === hash(text),
          "manifest evidence for case " + (i + 1),
        );
      }
      // lock.mjs assigned group before id. JSON property order is part of v1.
      return { source, provenance, labels, group, id };
    },
  );
  const candidates = json("selection-audit.json");
  const payload = { shared: { grader, task, dev }, cases, candidates };
  requireMatch(
    hash(JSON.stringify(payload)) === holdout,
    "frozen case data or selection ledger",
  );
  return index;
}
