import { displayReasons, offlineEffects } from "../../runner/src/checks";
import type { Comparison } from "../../contracts/src/experiment";
import { existsSync, writeFileSync } from "node:fs";
import { abandon, history, iterate, restore, select } from "../../runner/src/history";
import { initialRun } from "./setup";
import { diagnose } from "../../runner/src/diagnose";
import { compare, inspect } from "../../runner/src/run";
import { correctness, qualityLine } from "../../runner/src/gate";
import { exportBundle, verifyBundle } from "../../runner/src/bundle";
import { decide, type Decision } from "../../runner/src/decision";
import { developerChoice, promptText } from "./review";

function describe(d: Decision, comparison: Comparison, bundle?: string) {
  const { base, candidate, expected, savings, losses } = d.metrics;
  const { measurement, split, focus } = d.evidence;
  const usage = measurement === "fixture" ? "synthetic units" : "tokens";
  return [
    d.action.toUpperCase() + " • " + split + " • " + measurement + " • " + d.evidence.comparison,
    ...(d.evidence.complete
      ? [
          `Verified ${base.verified}/${expected} → ${candidate.verified}/${expected}   Lost pairs ${losses}`,
          ...(offlineEffects(comparison)
            ? []
            : [
                `Total ${usage} ${base.tokens ?? "unknown"} → ${candidate.tokens ?? "unknown"}   Savings per verified result ${savings === null ? "unknown" : savings.toFixed(1) + "%"}`,
              ]),
          `Calls ${base.calls} → ${candidate.calls}   Time ${base.elapsedMs} → ${candidate.elapsedMs} ms`,
        ]
      : [
          `Recorded ${base.attempts + candidate.attempts}/${2 * expected} attempts. ${d.metrics.wins + d.metrics.losses + d.metrics.ties}/${expected} pairs scored. No performance claim.`,
        ]),
    qualityLine(correctness(comparison)),
    ...displayReasons(comparison, d.reasons),
    d.next,
    ...(bundle
      ? ["Review: agent-lab report " + bundle + " --out " + d.evidence.comparison + ".html"]
      : focus
        ? [
            "Inspect: agent-lab inspect " +
              d.evidence[focus.variant ?? "candidate"] +
              " --case " +
              focus.caseId,
          ]
        : []),
  ].join("\n");
}

function code(d: Decision) {
  return d.action === "promote" ? 0 : d.action === "reject" ? 1 : 2;
}

export async function iterations(
  command: string,
  ids: string[],
  options: {
    config: string;
    bundleArg?: string;
    bundle?: string;
    reason?: string;
    split?: string;
    resume?: string;
    out?: string;
    limit?: string;
    budget?: string;
    pauseFile?: string;
    onProgress: (event: { run: string; message: string }) => void;
    configArg: string;
    historyArg?: string;
    continueFrom?: string;
  },
) {
  const { config, out, limit, configArg } = options;
  if (command === "decide") {
    const comparison = ids.length === 1 ? verifyBundle(ids[0]) : compare(ids[0], ids[1]);
    const decision = decide(comparison);
    return {
      result: decision,
      text: describe(decision, comparison, options.bundleArg) + "\nAssessment only. History unchanged.",
      exitCode: code(decision),
    };
  }
  if (command === "history") {
    const result = history(config);
    const saved = initialRun(config);
    const baseline = saved ? inspect(saved.run) : null;
    if (
      baseline &&
      (baseline.manifest.variant !== "base" ||
        baseline.manifest.split !== "dev" ||
        baseline.manifest.identity !== saved?.identity ||
        baseline.manifest.sourceHash !== saved?.source)
    )
      throw Error("Initial run does not match the saved snapshot.");
    const nextArgs = saved?.args ?? configArg;
    const initial = baseline
      ? { ...diagnose(baseline).result, iterate: "agent-lab iterate" + nextArgs + " --split dev" }
      : undefined;
    const last = result.iterations.at(-1);
    const current = result.versions.find(v => v.name === result.current);
    const review = !current?.acceptedAt && last?.version && last.version === result.current
      ? developerChoice(last.version, last.parent, options.historyArg, "", nextArgs)
      : undefined;
    const blocked = last?.maxTokens && last.spendUnknown;
    if (out) {
      const { renderHistory } = await import("../../report/src/history");
      writeFileSync(out, renderHistory(result, initial), { flag: "wx", mode: 0o600 });
    }
    const text = [
      ...(initial
        ? [
            "First baseline • " +
              initial.verified +
              "/" +
              initial.expected +
              " verified on dev" +
              (initial.incomplete ? " • incomplete" : "") +
              " • agent-lab diagnose " +
              initial.run,
          ]
        : []),
      result.current
        ? "Current baseline for iterate • " +
          result.current +
          " • each change is measured against its parent"
        : "No saved iterations. Start with agent-lab iterate" + nextArgs,
      ...result.iterations.map((i) =>
        [
          i.parent + " → " + (i.version ?? i.status) + " • " + i.split + " • " + i.hypothesis,
          "  " + i.candidate + "   " + i.completed + "/" + i.planned + " attempts",
          ...(i.reason ? ["  " + i.reason] : []),
          ...(i.decision
            ? [
                "  Verified " +
                  i.decision.metrics.base.verified +
                  " → " +
                  i.decision.metrics.candidate.verified +
                  "   " +
                  (i.decision.reasons[0] ?? i.decision.next),
                "  agent-lab report " +
                  i.base +
                  " " +
                  i.candidate +
                  " --out " +
                  i.decision.evidence.comparison +
                  ".html",
              ]
            : []),
        ].join("\n"),
      ),
      ...result.selections.map(
        (s) =>
          "Selected " +
          s.version +
          " from " +
          s.previous +
          " at " +
          s.time +
          (s.reason ? " • " + s.reason : ""),
      ),
      ...(out ? ["History saved to " + out] : []),
      ...(current?.acceptedAt
        ? [`Accepted ${current.name} for review on ${current.acceptedAt}. Ask before testing another change.`]
        : []),
      ...(review ? ["Ask the developer before continuing. Preview with " + review.preview] : []),
      ...(result.pending && blocked
        ? [
            "Token usage is unknown. Review the stopped run, then close it with agent-lab abandon " +
              result.pending +
              configArg,
          ]
        : result.pending
          ? [
              "Resume: agent-lab iterate" +
                nextArgs +
                " --split " +
                result.iterations.at(-1)!.split +
                " --resume " +
                result.pending,
            ]
          : []),
    ].join("\n");
    return { result: { ...result, initial, out, review }, text, exitCode: 0 };
  }
  if (command === "restore") {
    if (!out) throw Error("Choose a new file with --out FILE.");
    const result = restore(config, ids[0], out);
    return {
      result,
      text: "Copied " + ids[0] + " to " + out + ". Baseline unchanged.",
      exitCode: 0,
    };
  }
  if (command === "select" || command === "abandon") {
    const result =
      command === "select"
        ? select(config, ids[0], options.reason)
        : abandon(config, ids[0], options.reason);
    return {
      result,
      text:
        (command === "select" ? "" : "Iteration abandoned. ") +
        "Local baseline " +
        result.current +
        ". Project files unchanged.",
      exitCode: 0,
    };
  }
  if (limit && (!/^[1-9]\d*$/.test(limit) || !Number.isSafeInteger(Number(limit))))
    throw Error("--max-attempts must be a positive integer for both versions combined.");
  if (
    options.budget &&
    (!/^[1-9]\d*$/.test(options.budget) || !Number.isSafeInteger(Number(options.budget)))
  )
    throw Error("--max-tokens must be a positive integer for both versions combined.");
  if (out && existsSync(out)) throw Error("Choose an unused --out path before starting an iteration.");
  if (options.bundle && existsSync(options.bundle))
    throw Error("Choose an unused --bundle directory before starting an iteration.");
  const { comparison, result } = await iterate({
    config,
    maxTokens: options.budget ? Number(options.budget) : undefined,
    split: options.split ?? "dev",
    maxAttempts: limit ? Number(limit) : undefined,
    resume: options.resume,
    continueFrom: options.continueFrom,
    pauseFile: options.pauseFile,
    onProgress: options.onProgress,
  });
  const { decision, current, previous, pending } = result;
  const review = current !== previous
    ? developerChoice(current, previous, options.historyArg, "", configArg)
    : undefined;
  const report =
    "agent-lab report " +
    decision.evidence.base +
    " " +
    decision.evidence.candidate +
    " --out " +
    comparison.id +
    ".html";
  let warning: string | undefined;
  let reportSaved = false;
  if (out) {
    try {
      const { renderReport } = await import("../../report/src/index");
      writeFileSync(out, renderReport(comparison, false, review ? { current, previous } : undefined), { flag: "wx", mode: 0o600 });
      reportSaved = true;
    } catch {
      warning = "History saved. Could not write report. Run " + report;
    }
  }
  let bundle: string | undefined;
  if (options.bundle) {
    try {
      exportBundle(comparison, options.bundle);
      bundle = options.bundle;
    } catch {
      warning = [
        warning,
        "History saved. Could not write evidence. Run agent-lab export " +
          decision.evidence.base +
          " " +
          decision.evidence.candidate +
          " --out DIR",
      ]
        .filter(Boolean)
        .join("\n");
    }
  }
  const text = [
    describe(decision, comparison),
    ...(bundle ? ["Evidence saved to " + bundle + ". Review before sharing."] : []),
    "Local baseline " +
      previous +
      (previous !== current ? " → " + current : " retained") +
      ". Project files unchanged.",
    ...(result.preloadMs !== null
      ? ["Model preload " + result.preloadMs + " ms outside both timings"]
      : []),
    ...(result.budget
      ? [
          "Token budget " +
            (result.budget.spent ?? "unknown") +
            " / " +
            result.budget.maxTokens +
            " across both versions",
          ...(pending && result.budget.reached
            ? [
                result.budget.spent === null
                  ? "Usage missing. Inspect the failure and abandon the paused iteration."
                  : "To continue, supply --max-tokens above the total spent.",
              ]
            : []),
        ]
      : []),
    ...(warning ? [warning] : []),
    ...(review ? ["Review the evidence with " + review.preview, promptText(review)] : []),
    ...(reportSaved ? ["Report saved to " + out] : !out ? [report] : []),
    ...(out && decision.evidence.complete && decision.evidence.labeled
      ? ["agent-lab checks " + decision.evidence.base + " " + decision.evidence.candidate]
      : []),
    ...(pending && result.budget?.spent !== null
      ? [
          "Resume: agent-lab iterate" +
            configArg +
            " --split " +
            decision.evidence.split +
            " --resume " +
            pending,
        ]
      : []),
  ].join("\n");
  return {
    result: {
      ...result,
      review,
      quality: correctness(comparison),
      bundle,
      out: reportSaved ? out : undefined,
      warning,
    },
    text,
    exitCode: warning ? 2 : code(decision),
  };
}
