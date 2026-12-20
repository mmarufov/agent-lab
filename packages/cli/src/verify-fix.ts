import {
  accessSync,
  constants,
  lstatSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import { verifyBundle, exportBundle } from "../../runner/src/bundle";
import { verifyFix, checkValidation } from "../../runner/src/fix";
import { checkWorkload, run, type Options } from "../../runner/src/run";
import { requireUnseen } from "../../runner/src/history";
import { hash } from "../../runner/src/trace";
import { checkForCredentials } from "../../contracts/src/portable";
import { configSchema, type Comparison } from "../../contracts/src/experiment";
import { writeDraft } from "./draft";

type Repair = ReturnType<typeof verifyFix>;
type Settings = {
  config: string;
  target: string;
  require?: string[];
  validation?: string;
  bundle?: string;
  limit?: string;
  budget?: string;
  resume?: string;
  plan?: boolean;
  draft?: string;
  file?: string;
  run?: boolean;
  out?: string;
  onProgress: Options["onProgress"];
};

function describe(s: Repair["development"]) {
  const { base, candidate } = s.totals;
  const change = (n: number | null) =>
    n === null ? "unknown" : (n > 0 ? "+" : "") + n.toFixed(2) + "%";
  return [
    `${s.split === "dev" ? "Development" : "Separate validation"} • ${s.comparison}`,
    `Verified ${base.verified} → ${candidate.verified} of ${s.expected} • ${s.fixed} fixed • ${s.lost} lost`,
    `${s.failures.added} new failures • ${s.failures.unchanged} carried over • ${s.failures.unknown} unknown`,
    `${s.groups} groups • ${s.trials} trial(s) per case • ${s.measurement}`,
    s.budget === "unknown"
      ? "Resource comparison unavailable"
      : `Total tokens ${base.tokens} → ${candidate.tokens} (${change(s.tokenChange)}) • Time ${base.elapsedMs} → ${candidate.elapsedMs} ms (${change(s.timeChange)})`,
    `Functional tests ${s.tests} • Automatic promotion ${s.selection === "promote" ? "eligible" : "withheld"} • Release ${s.release}`,
    ...(s.maxRelativeGain !== null && s.maxRelativeGain < 20
      ? [
          `Even a perfect score would improve this baseline by only ${s.maxRelativeGain.toFixed(2)}%. Automatic promotion requires 20%.`,
        ]
      : []),
    ...(s.selection !== "promote"
      ? s.selectionReasons.filter(
          (r) => s.maxRelativeGain === null || s.maxRelativeGain >= 20 || !r.includes("gain below"),
        )
      : []),
    ...(s.diagnosticLosses
      ? [
          `Optional checks regressed in ${s.diagnosticLosses} trial(s). Inspect with triage before deciding.`,
        ]
      : []),
    ...s.requiredChecks.map(({ name, passed, missing }, i) => {
      const label = /^[a-zA-Z0-9_. -]+$/.test(name) ? name : `Custom check ${i + 1}`;
      return `${label} • ${passed}/${s.expected} passed • ${missing} unmatched`;
    }),
  ];
}

export function summary(result: Repair) {
  const { baseline, candidate, trials } = result.targetPasses;
  const { development, validation } = result;
  return [
    `Targeted fix • ${result.status.toUpperCase()} • ${result.target}`,
    `Target passed ${baseline}/${trials} → ${candidate}/${trials} development trials`,
    ...result.problems,
    "",
    ...describe(development),
    "",
    ...(validation
      ? [
          ...describe(validation),
          "",
          "The two sets use distinct recorded cases, groups and inputs.",
          "Their separation cannot establish blinding or rule out similar tasks.",
        ]
      : ["Development evidence only. No independent validation supplied."]),
    "A targeted check covers these trials only. Promotion and release remain separate.",
    ...(result.needsDecision
      ? [
          "Ask the developer whether to prepare a patch with --draft DIR, keep iterating or keep the baseline.",
        ]
      : []),
  ];
}

export function outputPath(path: string) {
  if (lstatSync(path, { throwIfNoEntry: false }))
    throw Error("Choose a new output path. Existing files are preserved.");
  const parent = realpathSync.native(dirname(path));
  accessSync(parent, constants.W_OK | constants.X_OK);
  // Avoid spending a run on two outputs that collide through aliases or
  // a case-insensitive filesystem. False positives are cheap before execution.
  return join(parent, basename(path)).normalize("NFC").toLowerCase();
}

// Planning reads only config metadata and evidence already collected on dev.
// Do not import a project adapter or load held-out tasks.
function estimate(dev: Comparison, before: Repair, path: string) {
  if (before.status !== "pass")
    throw Error("Resolve the development repair check before planning validation.");
  const parsed = configSchema.safeParse(JSON.parse(readFileSync(path, "utf8")));
  if (!parsed.success) throw Error("Invalid config. Check its shape with agent-lab guide cli.");
  const config = parsed.data;
  checkWorkload(config, dev.base.manifest);
  const cases = config.cases.filter((c) => c.split === "final");
  const groups = new Set(cases.map((c) => c.group.toLowerCase())).size;
  if (config.trials < 2 || groups < 2)
    throw Error("Plan at least two separate final groups and two trials per case.");
  if (
    new Set(config.cases.map((c) => c.id.toLowerCase())).size !== config.cases.length ||
    cases.some((c) =>
      dev.base.manifest.cases.some(
        (d) =>
          c.id.toLowerCase() === d.id.toLowerCase() ||
          c.group.toLowerCase() === d.group.toLowerCase(),
      ),
    )
  )
    throw Error("Use separate final case IDs and groups.");
  if (config.lock && config.lock !== before.candidateHash)
    throw Error("Configured lock conflicts with the development selection.");
  const s = before.development;
  const { base, candidate } = s.totals;
  const attempts = 2 * cases.length * config.trials;
  const scale = attempts / (2 * s.expected);
  const tokens =
    s.budget === "pass" && base.tokens && candidate.tokens
      ? Math.ceil(scale * (base.tokens + candidate.tokens))
      : null;
  const elapsedMs = Math.ceil(scale * (base.elapsedMs + candidate.elapsedMs));
  return {
    result: {
      action: "plan",
      needsDecision: true,
      cases: cases.length,
      groups,
      trials: config.trials,
      attempts,
      estimate: { tokens, elapsedMs },
      candidateHash: before.candidateHash,
      development: s.comparison,
    },
    text: [
      `Validation plan • ${cases.length} cases in ${groups} groups × ${config.trials} trials × 2 versions = ${attempts} attempts`,
      `Estimated from development • ${tokens === null ? "tokens unknown" : tokens + " total tokens"} • ${(elapsedMs / 60000).toFixed(1)} minutes of trial time`,
      "Actual cost can vary. No project code ran. Source and workload checks run at collection.",
      `Ask the developer before running with --run --bundle DIR --max-attempts ${attempts}.`,
    ].join("\n"),
    exitCode: 0,
  };
}

export async function verifyFixCommand(path: string, o: Settings) {
  const reportPath = o.out ? outputPath(o.out) : undefined;
  const dev = verifyBundle(path);
  const required = o.require ?? [];
  const before = verifyFix(dev, o.target, required);
  if (o.plan) return estimate(dev, before, o.config);
  const final = o.validation ? verifyBundle(o.validation) : undefined;
  let result = final ? verifyFix(dev, o.target, required, final) : before;
  if (o.run) {
    if (o.budget && (!/^[1-9]\d*$/.test(o.budget) || !Number.isSafeInteger(Number(o.budget))))
      throw Error("Use a positive integer for --max-tokens.");
    if (
      !o.bundle ||
      !o.limit ||
      !/^[1-9]\d*$/.test(o.limit) ||
      !Number.isSafeInteger(Number(o.limit))
    )
      throw Error(
        "Specify a new --bundle DIR and a positive --max-attempts N for the two arms combined.",
      );
    if (reportPath === outputPath(o.bundle)) throw Error("Use separate report and bundle paths.");
    if (before.status !== "pass")
      throw Error("Resolve the development repair check first. No validation attempts started.");
    const { comparison } = await run({
      variant: "both",
      config: o.config,
      split: "final",
      selected: before.candidateHash,
      validationParent: dev.base.manifest,
      validationKey: hash([dev.id, o.target, [...before.required].sort()]),
      resume: o.resume,
      maxAttempts: Number(o.limit),
      maxTokens: o.budget ? Number(o.budget) : undefined,
      onProgress: o.onProgress,
      onPlan(m) {
        checkValidation(dev, m);
        requireUnseen(m);
      },
    });
    if (!comparison) throw Error("Expected a paired final comparison.");
    const { base, candidate, expected } = comparison;
    const attempts = [...base.attempts, ...candidate.attempts];
    if (attempts.length < expected * 2) {
      const resume = base.manifest.id;
      const spent = attempts.every((a) => a.usage?.totalTokens)
        ? attempts.reduce((sum, a) => sum + a.usage!.totalTokens, 0)
        : null;
      return {
        result: {
          status: "paused",
          resume,
          spent,
          completed: attempts.length,
          planned: expected * 2,
          needsDecision: true,
          maxTokens: o.budget ? Number(o.budget) : undefined,
        },
        text: [
          `Validation paused • ${attempts.length}/${expected * 2} attempts • ${spent ?? "unknown"} tokens`,
          "Recorded attempts are preserved. No verdict or bundle yet.",
          `After approval, repeat this command with --resume ${resume}. Include the agreed total token budget.`,
        ].join("\n"),
        exitCode: 2,
      };
    }
    result = verifyFix(dev, o.target, required, comparison);
    try {
      exportBundle(comparison, o.bundle);
    } catch (error) {
      throw Error(
        `Validation recorded. Recover with agent-lab export ${comparison.base.manifest.id} ${comparison.candidate.manifest.id} --out DIR. ${error instanceof Error ? error.message : ""}`,
      );
    }
  }
  const text = summary({ ...result, needsDecision: result.needsDecision && !o.draft });
  let files: string[] | undefined;
  if (o.out || o.draft) {
    const note = [
      "# " + text[0],
      "",
      ...text.slice(1).map((line) => (line ? "- " + line : "")),
      "",
      "## Tested source",
      "",
      "- Baseline SHA-256  `" + result.baseHash + "`",
      "- Candidate SHA-256  `" + result.candidateHash + "`",
      "",
      ...(o.draft
        ? [
            o.file
              ? "Run git apply --check on change.patch before applying it."
              : "Compare before and after for the exact tested source.",
            "Local draft only. The project and baseline are unchanged. Check for sensitive data before sharing.",
            "",
          ]
        : []),
    ].join("\n");
    checkForCredentials(note);
    if (o.out) {
      const body = /\.html?$/i.test(o.out)
        ? (await import("../../report/src/fix")).renderFix(result)
        : note;
      writeFileSync(o.out, body, { mode: 0o600, flag: "wx" });
      text.push("Summary saved to " + o.out);
    } else if (o.draft) {
      if (result.status !== "pass")
        throw Error("A draft needs a passing targeted check. Review the failures without --draft.");
      files = writeDraft(dev, o.draft, note, o.file).paths;
      text.push("Local draft • " + files.join(" • "), "Project and baseline unchanged.");
    }
  }
  return {
    result: {
      ...result,
      out: o.out,
      bundle: o.bundle,
      ...(files && { action: "draft", needsDecision: false, files, draft: o.draft, file: o.file }),
    },
    text: text.join("\n"),
    exitCode: result.status === "pass" ? 0 : result.status === "fail" ? 1 : 2,
  };
}
