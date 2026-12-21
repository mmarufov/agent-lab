import { writeDraft } from "./draft";
import { gate } from "../../runner/src/gate";
import { reviewVersion } from "../../runner/src/history";
import { invocation, option } from "./assets";
import { initialRun, historyEntry } from "./setup";

export function developerChoice(
  version: string,
  parent: string,
  historyArg = "",
  requireArg = "",
  iterateArg = historyArg,
) {
  const preview = `${invocation} review ${version}${historyArg}${requireArg}`;
  const choices = [
    { action: "accept", label: "Accept for review", command: preview + " --out draft" },
    {
      action: "iterate",
      label: "Keep iterating from " + version,
      before:
        "Agree on a budget, edit the candidate and hypothesis, and repeat --entry FILE for a custom setup.",
      command: `${invocation} iterate${iterateArg} --split dev --continue-from ${version}`,
    },
    {
      action: "return",
      label: "Return to " + parent,
      command: invocation + " select " + parent + historyArg,
    },
  ];
  return { needsDecision: true, preview, question: "What would you like to do next?", choices };
}

export function promptText(choice: ReturnType<typeof developerChoice>) {
  return [
    choice.question,
    ...choice.choices.map(({ label, command }) => `  ${label}  •  ${command}`),
    "Wait for the developer's choice. Before another experiment, agree on a budget",
    "and edit the candidate and hypothesis. Repeat --entry FILE for a custom setup.",
  ].join("\n");
}

type ReviewOptions = {
  historyArg: string;
  requireArg: string;
  required: string[];
  out?: string;
  target?: string;
};

export function review(config: string, version: string, options: ReviewOptions) {
  const { historyArg, requireArg, required, out, target } = options;
  if (target && !out) throw Error("--target requires --out DIR to write a review patch.");
  const { parent, comparison, acceptedAt, accept } = reviewVersion(config, version);
  const { result: release } = gate(comparison, { require: required, release: true });
  const { delta, quality, status } = release;
  const { base, candidate } = comparison.totals;
  const { expected } = comparison;
  const { unchanged, added } = delta.failures;
  const number = (n: number | null) => n?.toLocaleString("en-US") ?? "unknown";
  const seconds = (ms: number) => (ms / 1000).toFixed(1) + "s";
  const summary = [
    `Verified ${base.verified}/${expected} → ${candidate.verified}/${expected} • ${delta.fixed.length} fixed • ${delta.lost.length} lost`,
    `Tokens ${number(base.tokens)} → ${number(candidate.tokens)} • Time ${seconds(base.elapsedMs)} → ${seconds(candidate.elapsedMs)}`,
    `Unchanged failures ${unchanged} • new failures ${added}`,
    `Release checks ${status === "pass" ? "passed" : status === "fail" ? "failed" : "unknown"} • ${quality.failed} failed • ${quality.unknown} unknown`,
  ];
  const unresolved = quality.rows
    .filter((r) => r.status !== "pass")
    .map((r) => `${r.caseId} #${r.trial} • ${r.reasons.join(", ")}`);
  const result = { version, parent, release, totals: comparison.totals };
  if (!out) {
    const entry = historyEntry(config);
    const decision = developerChoice(
      version,
      parent,
      historyArg,
      requireArg,
      initialRun(config)?.args ?? historyArg + (entry ? option("entry", entry) : ""),
    );
    return {
      result: { ...result, ...decision, acceptedAt, needsDecision: !acceptedAt },
      text: [
        `${version} • local baseline • ${parent} preserved`,
        ...summary,
        ...unresolved.slice(0, 5),
        ...(unresolved.length > 5 ? ["Use --json for every trial."] : []),
        acceptedAt
          ? `Accepted for review on ${acceptedAt}. Ask the developer before testing another change.`
          : promptText(decision),
      ].join("\n"),
      exitCode: 0,
    };
  }

  // Review notes can be copied into a public discussion. Omit free-form
  // model, grader and user content. Keep raw case details in the local CLI.
  const notes = [
    `# ${version} accepted for review against ${parent}`,
    "",
    ...summary.map((line) => "- " + line),
    "",
    `Measured on ${comparison.base.manifest.cases.length} cases × ${comparison.base.manifest.trials} trials in the locked final comparison.`,
    "Local acceptance leaves the release policy in effect. Nothing was deployed.",
    "",
    ...(delta.requiredChecks.length
      ? [
          "## Required checks",
          "",
          ...delta.requiredChecks.map(({ name, passed, missing }) => {
            const label = /^[A-Za-z0-9_. -]+$/.test(name) ? name : "Custom check";
            return `- ${label}  ${passed}/${expected} passed • ${missing} unmatched`;
          }),
          "",
        ]
      : []),
    "## Verify the change",
    "",
    target
      ? "Check change.patch with git apply --check from the project root before applying it."
      : "Compare the before and after files. They contain the exact tested source.",
    "",
    "- Comparison ID  `" + comparison.id + "`",
    "- Parent SHA-256  `" + delta.baseHash + "`",
    "- Candidate SHA-256  `" + delta.candidateHash + "`",
    "",
    "Inspect the original evidence locally with the same configuration and required checks.",
    "Review the source for sensitive data before sharing.",
    "",
  ].join("\n");
  const { paths, time } = writeDraft(comparison, out, notes, target, accept);
  return {
    result: {
      ...result,
      needsDecision: false,
      action: "accept",
      acceptedAt: time,
      out,
      target,
      files: paths,
    },
    text: [
      `Accepted ${version} • local baseline • ${parent} preserved`,
      ...summary,
      "Draft ready • " + paths.join(" • "),
      "Project files unchanged. Nothing published or deployed.",
    ].join("\n"),
    exitCode: 0,
  };
}
