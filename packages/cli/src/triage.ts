import type { Attempt, Comparison } from "../../contracts/src/experiment";
import { checkSummary, offlineEffects } from "../../runner/src/checks";
import { unscored } from "../../runner/src/diagnose";
import { invocation } from "./assets";
import { gate } from "../../runner/src/gate";

// Track only counts and the presence of state changes. Journals, prompts,
// answers, free-form grading details and provider errors stay in the report.
function observation(a: Attempt | null): {
  status: Attempt["status"] | "missing" | "unscored";
  verified?: boolean;
  writes?: number;
  stateChanged?: boolean;
} {
  if (!a) return { status: "missing" };
  const scored = a.status === "complete" && !unscored(a);
  const o = a.outcome;
  return {
    status: !scored && a.status === "complete" ? "unscored" : a.status,
    ...(scored && { verified: a.verified }),
    ...(o && { writes: o.changes.length, stateChanged: o.before !== o.after }),
  };
}

function issues(c: Comparison, rows: ReturnType<typeof gate>["result"]["quality"]["rows"]) {
  const checks = checkSummary(c);
  const different = new Set(checks.sameReplyDifferentEffects);
  const lost = rows.map(() => [] as string[]);
  const carried = rows.map(() => [] as string[]);
  for (const check of checks.checks) {
    for (const i of check.lost) lost[i].push(check.name);
    for (const i of check.bothFailed) carried[i].push(check.name);
  }
  return rows.map((row, index) => {
    const { base, candidate } = c.pairs[index];
    return {
      ...row,
      index,
      base: observation(base),
      candidate: observation(candidate),
      lostChecks: lost[index],
      carriedChecks: carried[index],
      sameReplyDifferentEffects: different.has(index),
    };
  });
}

type Trial = ReturnType<typeof issues>[number];

// A new test failure comes before a shared failure. Even a passing candidate
// merits inspection if a diagnostic check broke or a reply hides different effects.
function priority(t: Trial) {
  if (t.regression) return 0;
  if (t.status === "fail") return 1;
  if (t.status === "unknown") return 2;
  if (t.lostChecks.length) return 3;
  if (t.sameReplyDifferentEffects) return 4;
  return 5;
}

function rank(a: Trial, b: Trial) {
  return (
    priority(a) - priority(b) ||
    Number(!!b.candidate.writes) - Number(!!a.candidate.writes) ||
    Number(b.sameReplyDifferentEffects) - Number(a.sameReplyDifferentEffects)
  );
}

function summarize(caseId: string, trials: Trial[]) {
  const failures = trials.filter((t) => t.status === "fail");
  const passed = trials.filter((t) => t.status === "pass").length;
  const added = failures.filter((t) => t.regression).length;
  const findings = trials.filter((t) => priority(t) < 5).sort(rank);
  return {
    caseId,
    trials: trials.length,
    passed,
    added,
    carried: failures.length - added,
    unknown: trials.length - passed - failures.length,
    intermittent: passed > 0 && failures.length > 0,
    unknownWithWrites: trials.filter(t => t.status === "unknown" && t.candidate.writes).length,
    failuresWithWrites: failures.filter((t) => t.candidate.writes).length,
    writesWithoutStateChange: findings.filter(
      (t) => t.candidate.writes && !t.candidate.stateChanged,
    ).length,
    sameReplyDifferentEffects: findings.filter((t) => t.sameReplyDifferentEffects).length,
    findings,
  };
}

function describe(group: ReturnType<typeof summarize>) {
  const { caseId, trials, added, carried, unknown, intermittent, findings } = group;
  const names = (key: "lostChecks" | "carriedChecks") => {
    const unique = [...new Set(findings.flatMap((t) => t[key]))];
    return (
      unique
        .slice(0, 5)
        .map((n) => JSON.stringify(n.slice(0, 80)))
        .join(", ") + (unique.length > 5 ? ` +${unique.length - 5} more` : "")
    );
  };
  const lost = names("lostChecks"),
    shared = names("carriedChecks");
  const { failuresWithWrites, writesWithoutStateChange, sameReplyDifferentEffects } = group;
  const parts = [
    `${caseId} • ${trials} trial${trials === 1 ? "" : "s"}`,
    added && `${added} new`,
    carried && `${carried} carried over`,
    unknown && `${unknown} unknown`,
    intermittent && "intermittent",
    !added && !carried && !unknown && "diagnostic only",
  ];
  const repeats = (n: number) => n + (n === 1 ? " trial" : " trials");
  const symptoms = [
    group.unknownWithWrites && `Observed writes with an unknown verdict in ${repeats(group.unknownWithWrites)}`,
    failuresWithWrites && `Failed with writes in ${repeats(failuresWithWrites)}`,
    writesWithoutStateChange && `unchanged after writes in ${repeats(writesWithoutStateChange)}`,
    sameReplyDifferentEffects &&
      `same reply, different effects in ${repeats(sameReplyDifferentEffects)}`,
  ];
  return [
    parts.filter(Boolean).join(" • "),
    lost && "  Newly failed checks " + lost,
    shared && "  Checks failing on both sides " + shared,
    symptoms.some(Boolean) && "  " + symptoms.filter(Boolean).join(" • "),
  ]
    .filter(Boolean)
    .join("\n");
}

// The CLI resolves either a verified bundle or a matched local pair first.
// Use the exact same policy and exit status as the functional test gate.
export function triage(c: Comparison, required: string[] = [], bundleArg?: string) {
  const { result: tests, exitCode } = gate(c, { require: required });
  const { comparison, split, measurement, selection, base, candidate, delta } = tests;
  const { rows, ...quality } = tests.quality;
  const byCase = Map.groupBy(issues(c, rows), (t) => t.caseId);
  const cases = Array.from(byCase, ([id, trials]) => summarize(id, trials))
    .filter((g) => g.findings.length)
    .sort(
      (a, b) => rank(a.findings[0], b.findings[0]) || b.added - a.added || b.carried - a.carried,
    );
  const first = cases.at(0);
  const focus = first?.findings[0] ?? null;
  const report = `${comparison}.html`;
  const commands = bundleArg
    ? [`${invocation} report ${bundleArg} --out ${report}`]
    : focus
      ? [candidate, base].map((id) => `${invocation} inspect ${id} --case ${focus.caseId}`)
      : [`${invocation} decide ${base} ${candidate}`];
  const action = !focus
    ? "No flagged trials. Review the selection rules and budget separately."
    : focus.status === "unknown"
      ? "Resolve missing evidence or unmatched checks before judging this case."
      : first?.writesWithoutStateChange
        ? "Inspect writes in the journal. An unchanged final state can hide a redundant or reversed action."
        : first?.intermittent
          ? "Compare passing and failing repeats of this input."
          : first?.sameReplyDifferentEffects
            ? "Compare recorded changes and final state on both sides. Identical replies can hide different actions."
            : "Trace the failing condition back to the original request and tool results.";
  const result = {
    comparison,
    split,
    measurement,
    base,
    candidate,
    baseHash: delta.baseHash,
    candidateHash: delta.candidateHash,
    selection,
    selectionReasons: tests.selectionReasons,
    totals: c.totals,
    quality,
    sameReplyDifferentEffects: delta.sameReplyDifferentEffects.length,
    scored: delta.scored,
    fixed: delta.fixed.length,
    lost: delta.lost.length,
    failures: delta.failures,
    cases,
    focus,
    action,
    commands,
  };
  const { base: a, candidate: b } = c.totals;
  const unit = measurement === "fixture" ? "synthetic units" : "tokens";
  const text = [
    `${comparison} • ${split} • ${measurement}`,
    `Tests ${quality.status.toUpperCase()} • ${delta.failures.added} new failure${delta.failures.added === 1 ? "" : "s"} • ${delta.failures.unchanged} carried over • ${quality.unknown} unknown`,
    (delta.scored === quality.expected
      ? `Verified ${a.verified} → ${b.verified} • `
      : "Incomplete comparison • ") +
      `${result.fixed} fixed • ${result.lost} lost • ${delta.scored}/${quality.expected} scored pairs`,
    (offlineEffects(c)
      ? "No model calls"
      : `Recorded ${unit} ${a.tokens ?? "unknown"} → ${b.tokens ?? "unknown"}`) +
      ` • Time ${a.elapsedMs} → ${b.elapsedMs} ms`,
    result.sameReplyDifferentEffects > 0 &&
      `Same reply, different effects • ${result.sameReplyDifferentEffects} of ${quality.expected} pairs`,
    measurement === "fixture" && "Synthetic example. This cannot pass the gate.",
    ...cases.slice(0, 5).map(describe),
    cases.length > 5 && `${cases.length - 5} more cases. Use --json for every finding.`,
    focus &&
      `Focus ${focus.caseId} #${focus.trial} • ${focus.reasons.join(", ") || "diagnostic only"}`,
    action,
    ...commands,
    bundleArg && focus && `Open ${report}#trial-${focus.index}`,
    split === "final" &&
      focus &&
      "Reproduce the issue on separate development cases. Keep future final inputs unseen.",
    `Local selection assessment • ${selection}. History unchanged.`,
    !focus && selection !== "promote" && tests.selectionReasons[0],
  ]
    .filter(Boolean)
    .join("\n");
  return { result, text, exitCode };
}
