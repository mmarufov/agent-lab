import type { Comparison } from "../../contracts/src/experiment";
import { checkSummary, requireChecks } from "./checks";
import { decide } from "./decision";
import { scoredCounts, scoredPair } from "./compare";

export function requiredChecks(names: string[]) {
  const required = [...new Set(names)];
  if (required.some((n) => !n.trim() || n.length > 256) || required.length > 64)
    throw Error("Require up to 64 nonempty check names of at most 256 characters each.");
  return required;
}

// All callers first load and reconcile the comparison from runs or a sealed
// bundle. This is an absolute correctness check, independent of relative gain.
export function assessTests(c: Comparison, names: string[] = []) {
  const required = requiredChecks(names);
  let added = 0;
  const rows = c.pairs.map(({ caseId, trial, base, candidate }) => {
    const common = { caseId, trial };
    if (!base?.grade || !candidate?.grade || !scoredPair(base, candidate))
      return { ...common, status: "unknown", regression: false, reasons: ["Incomplete or unscored pair"] };
    const missing = required.filter(
      (n) => ![base.grade, candidate.grade].every((g) => g?.checks.some((k) => k.name === n)),
    );
    const failed = required.filter((n) => candidate.grade!.checks.some((k) => k.name === n && !k.pass));
    const reasons = [
      ...(!candidate.verified ? [base.verified ? "Lost verified result" : "Still unverified"] : []),
      ...(!candidate.grade.format ? ["Invalid format"] : []),
      ...(candidate.grade.unsupported ? ["Unsupported result"] : []),
      ...failed.map((n) => "Failed " + JSON.stringify(n)),
      ...missing.map((n) => "Unmatched " + JSON.stringify(n)),
    ];
    const status = missing.length ? "unknown" : reasons.length ? "fail" : "pass";
    // Count each failed trial once. An already unverified result can still
    // lose correctness, evidence, or another condition that previously held.
    const regression =
      status === "fail" &&
      ((base.verified && !candidate.verified) ||
        (base.grade.correct && !candidate.grade.correct) ||
        (base.grade.citations && !candidate.grade.citations) ||
        (base.grade.format && !candidate.grade.format) ||
        (!base.grade.unsupported && candidate.grade.unsupported) ||
        failed.some((n) => !base.grade!.checks.some((k) => k.name === n && !k.pass)));
    if (regression) added++;
    return { ...common, status, regression, reasons };
  });
  const passed = rows.filter((r) => r.status === "pass").length;
  const failed = rows.filter((r) => r.status === "fail").length;
  const unknown = c.expected - passed - failed;
  const status =
    unknown || !c.expected || c.base.manifest.measurement === "fixture"
      ? "unknown"
      : failed
        ? "fail"
        : "pass";
  return {
    quality: { status, expected: c.expected, passed, failed, unknown, required, rows },
    failures: { unchanged: failed - added, added, unknown },
  };
}

export function correctness(c: Comparison, names: string[] = []) {
  return assessTests(c, names).quality;
}

export function qualityLine(q: ReturnType<typeof correctness>) {
  return (
    "Candidate tests • " +
    q.status.toUpperCase() +
    " • " +
    q.passed +
    "/" +
    q.expected +
    " passed • " +
    q.failed +
    " failed" +
    (q.unknown ? " • " + q.unknown + " unknown" : "")
  );
}

export function gate(c: Comparison, options: { require?: string[]; release?: boolean } = {}) {
  const decision = decide(c);
  const { quality, failures } = assessTests(c, options.require ?? []);
  const mode = options.release ? "release" : "tests";
  const selection = decision.action;
  const status =
    quality.status !== "pass" || !options.release
      ? quality.status
      : selection === "promote"
        ? "pass"
        : selection === "reject"
          ? "fail"
          : "unknown";
  const checks = checkSummary(c);
  const lost: { caseId: string; trial: number }[] = [],
    fixed: typeof lost = [];
  const counts = scoredCounts(c);
  for (const { caseId, trial, base, candidate } of c.pairs) {
    if (!base || !candidate || !scoredPair(base, candidate)) continue;
    if (base.verified && !candidate.verified) lost.push({ caseId, trial });
    if (!base.verified && candidate.verified) fixed.push({ caseId, trial });
  }
  const delta = {
    baseHash: c.base.manifest.sourceHash,
    candidateHash: c.candidate.manifest.sourceHash,
    baseVerified: counts.base,
    candidateVerified: counts.candidate,
    scored: counts.scored,
    lost,
    fixed,
    failures,
    requiredChecks: quality.required.length ? requireChecks(checks, quality.required).required : [],
    sameReplyDifferentEffects: checks.sameReplyDifferentEffects.map((i) => checks.trials[i]),
  };
  const result = {
    comparison: c.id,
    policy: decision.evidence.policy,
    historyChecked: false,
    ...(!c.policy && { recordedVerdict: c.verdict }),
    delta,
    mode,
    status,
    selection,
    selectionReasons: decision.reasons,
    base: decision.evidence.base,
    candidate: decision.evidence.candidate,
    split: decision.evidence.split,
    measurement: decision.evidence.measurement,
    quality,
  };
  const text = [
    status.toUpperCase() + " • " + mode + " • " + c.id,
    ...(!c.policy ? ["Recorded verdict (policy 1) " + c.verdict + ". Current assessment uses policy 2."] : []),
    (counts.scored ? "Verified " +
      delta.baseVerified +
      " → " +
      delta.candidateVerified +
      " of " +
      counts.scored + " scored pairs" : "No scored pairs") +
      (counts.scored < c.expected ? " • " + (c.expected - counts.scored) + " unscored" : "") +
      " • " +
      lost.length +
      " lost • " +
      fixed.length +
      " fixed",
    ...(delta.sameReplyDifferentEffects.length
      ? ["Same reply, different effects • " + delta.sameReplyDifferentEffects.length + " trials"]
      : []),
    "Candidate checks • " +
      quality.passed +
      "/" +
      quality.expected +
      " passed • " +
      quality.failed +
      " failed • " +
      quality.unknown +
      " unknown",
    "Local baseline assessment • " + selection + " • " + result.split + " • " + result.measurement,
    ...(quality.failed
      ? [`Unchanged failures ${failures.unchanged} • new failures ${failures.added}`]
      : []),
    ...(options.release ? ["Offline assessment. Confirm holdout freshness in the original project history."] : []),
    ...(options.release && selection === "promote" && status !== "pass"
      ? ["The change qualifies for local use. The release check does not undo an accepted version."]
      : []),
    ...(c.base.manifest.measurement === "fixture" ? ["Synthetic fixture. No passing gate."] : []),
    ...(options.release && selection !== "promote" ? decision.reasons : []),
    ...quality.rows
      .filter((row) => row.status !== "pass")
      .slice(0, 8)
      .map((row) => row.caseId + " #" + row.trial + " • " + row.reasons.join(", ")),
    ...(quality.failed + quality.unknown > 8 ? ["Use --json for every trial."] : []),
    options.release
      ? "Release checks require passing tests and promotion eligibility. Nothing was deployed."
      : "Functional tests only. Add --release to also require promotion eligibility.",
  ].join("\n");
  return { result, text, exitCode: status === "unknown" ? 2 : status === "fail" ? 1 : 0 };
}

// Never export source, answers, tool output, or free-form grader details to CI.
export function junit(g: ReturnType<typeof gate>["result"]) {
  const xml = (s: string) =>
    s
      .replace(/[^\x20-\x7e\u00a0-\ud7ff\ue000-\ufffd]/gu, "\ufffd")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&apos;");
  const tests = g.quality.rows.map((r) => ({
    name: r.caseId + " #" + r.trial,
    status: r.status,
    message: r.reasons.join(", "),
  }));
  if (g.measurement === "fixture")
    tests.push({ name: "Measured workload", status: "unknown", message: "Synthetic fixture" });
  if (g.mode === "release")
    tests.push({
      name: "Promotion eligibility",
      status: g.selection === "promote" ? "pass" : g.selection === "reject" ? "fail" : "unknown",
      message: g.selection,
    });
  const failures = tests.filter((t) => t.status === "fail").length,
    errors = tests.filter((t) => t.status === "unknown").length;
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<testsuite name="Agent Lab ' +
      xml(g.comparison) +
      '" tests="' +
      tests.length +
      '" failures="' +
      failures +
      '" errors="' +
      errors +
      '">',
    ...tests.map(
      (t) =>
        '<testcase classname="agentlab.' +
        xml(g.split) +
        '" name="' +
        xml(t.name) +
        '">' +
        (t.status === "pass"
          ? ""
          : "<" + (t.status === "fail" ? "failure" : "error") + ' message="' + xml(t.message) + '"/>') +
        "</testcase>",
    ),
    "</testsuite>\n",
  ].join("\n");
}
