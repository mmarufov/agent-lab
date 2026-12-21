import { invocation } from "./assets";
import { createHash } from "node:crypto";
import { accessSync, constants, lstatSync, statSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { comparisonSchema, configSchema } from "../../contracts/src/experiment";
import { gate, junit, requiredChecks } from "../../runner/src/gate";
import type { RunLimits } from "../../runner/src/limits";
import { boundedFile, workloadReader } from "../../runner/src/inputs";
import { compare, run, verifyBundle } from "../../runner/src/index";

type Options = RunLimits & {
  resume?: string;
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
  return createHash("sha256").update(boundedFile(path, 128 * 1024 * 1024)).digest("hex");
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
    const read = workloadReader(config);
    const plan = configSchema.parse(JSON.parse(read(resolve(config))));
    for (const role of roles) {
      if (options[role]) match(role, createHash("sha256").update(read(plan[role])).digest("hex"));
    }
  }
  const live = !ids.length
    ? await run({
        config, variant: "both", split: "dev", onProgress, resume: options.resume,
        maxAttempts: options.maxAttempts, maxTokens: options.maxTokens,
      })
    : undefined;
  const comparison = live ? live.comparison
    : ids.length === 1 ? verifyBundle(ids[0]) : compare(ids[0], ids[1]);
  if (!comparison) throw Error("No paired comparison. Inspect the saved runs.");
  comparisonSchema.parse(comparison);
  for (const role of roles) match(role, comparison[role].manifest.sourceHash);
  const answer = gate(comparison, { require: options.require, release: options.release });
  if (options.junit) writeFileSync(options.junit, junit(answer.result), { flag: "wx", mode: 0o600 });
  if (!ids.length)
    answer.text +=
      "\nReview: " + invocation + " report " +
      answer.result.base +
      " " +
      answer.result.candidate +
      " --out " +
      comparison.id +
      ".html";
  if (!live) return answer;
  const missing = comparison.base.attempts.length + comparison.candidate.attempts.length < 2 * comparison.expected;
  const resume = missing && live.budget?.spent !== null ? comparison.base.manifest.id : undefined;
  if (missing)
    answer.text += resume
      ? "\nAfter approval, repeat the gate with --resume " + resume +
        (live.budget ? " and the agreed --max-tokens total" : "") +
        (options.junit ? ". Choose a fresh --junit path" : "") + "."
      : "\nUsage unknown. Inspect the failed attempt before doing any more work.";
  return {
    ...answer,
    result: { ...answer.result, ...(live.budget && { budget: live.budget }), ...(resume && { resume }) },
  };
}
