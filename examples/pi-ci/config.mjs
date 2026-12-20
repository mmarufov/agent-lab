// Build a portable, editable configuration from a curator-produced case index.
import { readFileSync, writeFileSync } from "node:fs";
import { resolve, relative, dirname } from "node:path";
import { fileURLToPath } from "node:url";

import { hash } from "./prepare.mjs";
import { verifyRelease } from "./release.mjs";

const args = process.argv.slice(2);
const citations = args.at(-1) === "--citations";
if (citations) args.pop();
const [data, modules, bin, split = "dev", lock] = args;
const extension = citations ? "citations/index.ts" : "candidate/index.ts";
if (
  args.length > 5 ||
  !data ||
  !modules ||
  !bin ||
  !["dev", "final"].includes(split) ||
  (split === "final" && !lock)
)
  throw Error(
    "Usage: node config.mjs DATA_DIR PI_NODE_MODULES HELPER_DIR [final SHA256] [--citations]",
  );
const root = resolve(data);
const here = dirname(fileURLToPath(import.meta.url));
const file = (name) => relative(root, resolve(here, name));
if (split === "final" && lock !== hash(readFileSync(resolve(here, extension))))
  throw Error("Candidate source differs from the selected SHA-256");
const config = {
  version: 1,
  task: readFileSync(resolve(here, "task.txt"), "utf8").trim(),
  measurement: "provider",
  base: file("baseline.ts"),
  candidate: file(extension),
  ...(citations && { objective: "reliability" }),
  hypothesis: citations
    ? "Correct only misplaced line IDs for unique verbatim quotes in a complete CI log Pi read. Expect more verified diagnoses with unchanged model calls."
    : "On large CI reads, return verbatim windows around diagnostics, step boundaries and teardown. Keep original lines on explicit offset reads.",
  adapter: file("adapter.mjs"),
  verifier: file("grade.mjs"),
  settings: {
    modules: relative(root, resolve(modules)),
    bin: relative(root, resolve(bin)),
    port: 31439,
    ...(citations && { citationAudit: true }),
  },
  timeoutMs: 240000,
  trials: split === "dev" ? 1 : 3,
  seed: 42,
  lock,
  cases:
    split === "final"
      ? verifyRelease(root, { candidate: lock })
      : JSON.parse(readFileSync(resolve(root, "dev.json"))),
};
writeFileSync(
  resolve(root, "lab-" + split + ".json"),
  JSON.stringify(config, null, 2) + "\n",
  { flag: "wx" },
);
