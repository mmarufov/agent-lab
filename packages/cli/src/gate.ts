import { createHash } from "node:crypto";
import { accessSync, constants, lstatSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { comparisonSchema, configSchema } from "../../contracts/src/experiment";
import { gate, junit, requiredChecks } from "../../runner/src/gate";
import { compare, run, verifyBundle } from "../../runner/src/index";

type Options = {
  config: string;
  candidate?: string;
  base?: string;
  require?: string[];
  release?: boolean;
  junit?: string;
  onProgress: (event: { run: string; message: string }) => void;
};

const roles = ["base", "candidate"] as const;
function fileDigest(path: string) {
  const info = lstatSync(path);
  if (!info.isFile() || info.size > 128 * 1024 * 1024)
    throw Error("Choose a regular source file no larger than 128 MiB.");
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

// Check requested source pins before starting a live run and again against
// the sealed bytes afterwards. Never run code to validate offline evidence.
export async function gateCommand(ids: string[], options: Options) {
  const { config, onProgress } = options;
  requiredChecks(options.require ?? []);
  if (options.junit) {
    const parent = dirname(options.junit);
    if (
      lstatSync(options.junit, { throwIfNoEntry: false }) ||
      !statSync(parent, { throwIfNoEntry: false })?.isDirectory()
    )
      throw Error("Choose an unused --junit path in an existing directory.");
    accessSync(parent, constants.W_OK);
  }
  const match = (role: (typeof roles)[number], expected: string) => {
    const path = options[role];
    if (path && fileDigest(path) !== expected)
      throw Error(
        "The supplied --" + role + " file does not match this evidence. Re-evaluate the current change.",
      );
  };
  if (!ids.length && (options.base || options.candidate)) {
    const plan = configSchema.parse(JSON.parse(readFileSync(config, "utf8")));
    for (const role of roles) {
      if (options[role]) match(role, fileDigest(resolve(dirname(config), plan[role])));
    }
  }
  const comparison =
    ids.length === 2
      ? compare(ids[0], ids[1])
      : ids.length === 1
        ? verifyBundle(ids[0])
        : (await run({ config, variant: "both", split: "dev", onProgress })).comparison;
  if (!comparison) throw Error("No paired comparison. Inspect the saved runs.");
  comparisonSchema.parse(comparison);
  for (const role of roles) match(role, comparison[role].manifest.sourceHash);
  const answer = gate(comparison, { require: options.require, release: options.release });
  if (options.junit) writeFileSync(options.junit, junit(answer.result), { flag: "wx", mode: 0o600 });
  if (!ids.length)
    answer.text +=
      "\nReview: agent-lab report " +
      answer.result.base +
      " " +
      answer.result.candidate +
      " --out " +
      comparison.id +
      ".html";
  return answer;
}
