import type { Comparison, Manifest } from "../../contracts/src/experiment";
import { checkSummary, displayReasons } from "./checks";
import { gate } from "./gate";
import { exceedsOverhead } from "./estimator";
import { exposures } from "./freshness";
import { experimentContext } from "./history";
import { hash } from "./trace";

// A repair on a nearly perfect baseline may never reach a global growth
// threshold. Keep its evidence separate from promotion and release.
export function checkValidation(dev: Comparison, final: Manifest) {
  const original = dev.base.manifest;
  if (
    final.split !== "final" ||
    !final.series ||
    final.series.lock !== dev.candidate.manifest.sourceHash ||
    final.base !== original.sourceHash ||
    experimentContext(final) !== experimentContext(original)
  )
    throw Error(
      "Validation needs a locked final pair with the same baseline, candidate, task, verifier, runtime and settings.",
    );
  if (final.trials < 2 || new Set(final.cases.map((c) => c.group.toLowerCase())).size < 2)
    throw Error("Validation requires at least two trials and two independent groups.");
  const ids = new Set(original.cases.map((c) => c.id.toLowerCase()));
  // Imported development evidence may have no entry in the local study.
  // Check the two workloads for shared groups or normalized sources.
  const used = new Set(exposures(original));
  const runs = [original.id, dev.candidate.manifest.id];
  if (
    runs.includes(final.series.base) ||
    runs.includes(final.series.candidate) ||
    final.cases.some((c) => ids.has(c.id.toLowerCase())) ||
    exposures(final).some((key) => used.has(key))
  )
    throw Error("Validation must use separate run IDs, cases, groups and source inputs.");
}

function measure(c: Comparison, names: string[]) {
  const { result: release } = gate(c, { require: names, release: true });
  const { base, candidate } = c.totals;
  const { quality, delta } = release;
  const trusted =
    release.measurement === "provider" && c.base.manifest.adapter !== hash("process-v1");
  const complete = quality.status !== "unknown";
  // The runner measures elapsed time even for a plain local function.
  // Report each complete metric independently. Enforcing the joint budget
  // still needs both trusted token usage and timing for every attempt.
  const finished = c.pairs.length === c.expected && c.pairs.every(({ base, candidate }) =>
    base?.status === "complete" && candidate?.status === "complete");
  const metered = trusted && finished && c.pairs.every(({ base, candidate }) =>
    base?.usage?.totalTokens && candidate?.usage?.totalTokens);
  const timed = finished && release.measurement !== "fixture" && c.pairs.every(({ base, candidate }) =>
    base?.elapsedMs && candidate?.elapsedMs);
  const overhead = (a: number | null, b: number | null) =>
    a && b ? (100 * (b - a)) / a : null;
  const tokens = metered ? overhead(base.tokens, candidate.tokens) : null;
  const time = timed ? overhead(base.elapsedMs, candidate.elapsedMs) : null;
  const overLimit = exceedsOverhead(base.tokens, candidate.tokens, release.policy) ||
    exceedsOverhead(base.elapsedMs, candidate.elapsedMs, release.policy);
  const budget = tokens === null || time === null ? "unknown" : overLimit ? "fail" : "pass";
  return {
    comparison: c.id,
    split: release.split,
    measurement: release.measurement,
    groups: new Set(c.base.manifest.cases.map((t) => t.group.toLowerCase())).size,
    trials: c.base.manifest.trials,
    expected: c.expected,
    totals: c.totals,
    tests: quality.status,
    passed: quality.passed,
    failures: delta.failures,
    newFailures: quality.rows.filter((r) => r.regression),
    fixed: delta.fixed.length,
    lost: delta.lost.length,
    requiredChecks: delta.requiredChecks,
    diagnosticLosses: new Set(
      checkSummary(c)
        .checks.filter((row) => !quality.required.includes(row.name))
        .flatMap((row) => row.lost),
    ).size,
    budget,
    tokenChange: tokens,
    timeChange: time,
    selection: release.selection,
    selectionReasons: displayReasons(c, release.selectionReasons),
    release: release.status,
    maxRelativeGain:
      c.reliability && base.verified && complete
        ? (100 * (c.expected - base.verified)) / base.verified
        : null,
  };
}

export function verifyFix(dev: Comparison, target: string, names: string[], final?: Comparison) {
  if (dev.base.manifest.split !== "dev")
    throw Error("Use a development bundle to reproduce a known issue. Keep final cases separate.");
  if (!dev.base.manifest.series)
    throw Error(
      "Use a paired development comparison from iterate or pair. Separate runs cannot establish a repair.",
    );
  const targets = dev.pairs.filter((p) => p.caseId === target);
  if (!targets.length)
    throw Error("Unknown --case. Choose a development case from agent-lab triage.");
  if (final) checkValidation(dev, final.base.manifest);
  const development = measure(dev, names);
  const validation = final ? measure(final, names) : undefined;
  const stages = validation ? [development, validation] : [development];
  const passed = (side: "base" | "candidate") =>
    targets.filter((p) => {
      const a = p[side];
      if (!a?.verified || !a.grade?.format || a.grade.unsupported) return false;
      return names.every((name) => {
        const checks = a.grade!.checks.filter((k) => k.name === name);
        return checks.length > 0 && checks.every((k) => k.pass);
      });
    }).length;
  const baseline = passed("base"),
    candidate = passed("candidate");
  const trials = targets.length;
  const incomplete = stages.some((s) => s.tests === "unknown");
  const reproduced = !incomplete && baseline < trials;
  const problems: string[] = [];
  if (incomplete) problems.push("Incomplete, unmatched or synthetic evidence. No repair claim.");
  else if (!reproduced)
    problems.push(
      "The issue did not reproduce on the baseline. Compare the failing version as base against a proposed repair.",
    );
  else if (candidate !== trials) problems.push("The candidate still fails the target.");
  let missingUsage = false;
  for (const s of stages) {
    if (s.failures.added)
      problems.push(
        `${s.split} has ${s.failures.added} newly failing trial(s). Inspect with triage.`,
      );
    if (s.budget === "fail")
      problems.push(`${s.split} exceeded the 10% token or elapsed time limit.`);
    if (s.budget === "unknown" && s.measurement === "provider") {
      missingUsage = true;
      problems.push(`${s.split} lacks complete trusted usage or timing.`);
    }
  }
  const noControls = validation?.passed === 0 && !validation.failures.added;
  if (noControls)
    problems.push("No passing validation trials. The development repair lacks a usable control.");
  const status =
    incomplete || !reproduced || missingUsage || noControls
      ? "unknown"
      : problems.length
        ? "fail"
        : "pass";
  return {
    status,
    target,
    needsDecision: status === "pass",
    baseHash: dev.base.manifest.sourceHash,
    candidateHash: dev.candidate.manifest.sourceHash,
    required: [...new Set(names)],
    targetPasses: { baseline, candidate, trials },
    development,
    validation,
    problems,
  };
}
