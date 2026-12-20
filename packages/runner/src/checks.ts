import type { Attempt, Comparison } from "../../contracts/src/experiment";
import { unscored } from "./diagnose";

function measured(a: Attempt | null) {
  return !!a && a.status === "complete" && !!a.grade && !unscored(a);
}

// Distinguish a complete, host-observed offline action test from a provider
// integration with missing usage. Neither may claim a token reduction.
export function offlineEffects(c: Comparison): boolean {
  return (
    c.base.manifest.measurement === "instrumented" &&
    c.expected > 0 &&
    c.pairs.length === c.expected &&
    c.pairs.every(({ base, candidate }) =>
      [base, candidate].every(
        (a) => a?.status === "complete" && a.calls === 0 && a.outcome,
      ),
    )
  );
}

export function displayReasons(c: Comparison, reasons: string[]) {
  if (!offlineEffects(c)) return reasons;
  return [
    "No model calls. This test checks recorded actions and cannot measure token savings.",
    ...reasons.filter((r) => r !== "Token usage is unknown."),
  ];
}

// One vote per named condition and trial. A repeated check (one per item,
// for instance) passes only when every occurrence passes in that trial.
function results(a: Attempt | null) {
  const names = new Map<string, boolean>();
  if (measured(a)) {
    for (const { name, pass } of a!.grade!.checks)
      names.set(name, pass && names.get(name) !== false);
  }
  return names;
}

type Row = {
  name: string;
  matched: number;
  basePassed: number;
  candidatePassed: number;
  fixed: number[];
  lost: number[];
  bothFailed: number[];
};

// Derive from a verified comparison only. This is diagnostic. Named checks
// have verifier-specific meaning and cannot replace the promotion policy.
export function checkSummary(c: Comparison) {
  const rows = new Map<string, Row>();
  const observed: number[] = [];
  const sameReplyDifferentEffects: number[] = [];
  const failedWithWrites = { base: [] as number[], candidate: [] as number[] };
  for (const [index, { base, candidate }] of c.pairs.entries()) {
    const original = results(base);
    const proposed = results(candidate);
    for (const name of new Set([...original.keys(), ...proposed.keys()])) {
      let row = rows.get(name);
      if (!row) {
        row = {
          name,
          matched: 0,
          basePassed: 0,
          candidatePassed: 0,
          fixed: [],
          lost: [],
          bothFailed: [],
        };
        rows.set(name, row);
      }
      const before = original.get(name),
        after = proposed.get(name);
      if (before === undefined || after === undefined) continue;
      row.matched++;
      row.basePassed += Number(before);
      row.candidatePassed += Number(after);
      if (before && !after) row.lost.push(index);
      if (!before && after) row.fixed.push(index);
      if (!before && !after) row.bothFailed.push(index);
    }
    if (
      !base?.outcome ||
      !candidate?.outcome ||
      !measured(base) ||
      !measured(candidate)
    )
      continue;
    observed.push(index);
    if (!base.verified && base.outcome.changes.length)
      failedWithWrites.base.push(index);
    if (!candidate.verified && candidate.outcome.changes.length)
      failedWithWrites.candidate.push(index);
    if (
      base.answer === candidate.answer &&
      (base.outcome.after !== candidate.outcome.after ||
        JSON.stringify(base.outcome.changes) !==
          JSON.stringify(candidate.outcome.changes))
    )
      sameReplyDifferentEffects.push(index);
  }
  const trials = c.pairs.map(({ caseId, trial }) => ({ caseId, trial }));
  const checks = [...rows.values()].sort(
    (a, b) =>
      b.lost.length - a.lost.length ||
      b.bothFailed.length - a.bothFailed.length ||
      b.fixed.length - a.fixed.length,
  );
  return {
    comparison: c.id,
    split: c.base.manifest.split,
    measurement: c.base.manifest.measurement,
    expected: c.expected,
    trials,
    checks,
    observed,
    sameReplyDifferentEffects,
    failedWithWrites,
  };
}

// A release check can be stricter than the relative comparison. For example,
// one unauthorized write still matters if the original made the same mistake.
export function requireChecks(
  s: ReturnType<typeof checkSummary>,
  names: string[],
) {
  if (!names.length || names.some((name) => !name.trim()))
    throw Error("Specify a nonempty verifier check name.");
  const rows = new Map(s.checks.map((row) => [row.name, row]));
  const required = [...new Set(names)].map((name) => {
    const row = rows.get(name);
    const missing = s.expected - (row?.matched ?? 0);
    const passed = row?.candidatePassed ?? 0;
    const status =
      missing || !s.expected
        ? "unknown"
        : passed === s.expected
          ? "pass"
          : "fail";
    return {
      name,
      status,
      passed,
      missing,
      failed: (row?.matched ?? 0) - passed,
    };
  });
  const exitCode = required.some((r) => r.status === "unknown")
    ? 2
    : required.some((r) => r.status === "fail")
      ? 1
      : 0;
  return { required, exitCode };
}

export function describeChecks(s: ReturnType<typeof checkSummary>) {
  const sample = (indexes: number[]) =>
    indexes
      .slice(0, 3)
      .map((i) => s.trials[i].caseId + " #" + s.trials[i].trial)
      .join(", ");
  return [
    s.comparison +
      " • " +
      s.split +
      " • " +
      s.measurement +
      " • " +
      s.expected +
      " planned pairs",
    ...(s.observed.length
      ? [
          "Host observations on both sides • " +
            s.observed.length +
            "/" +
            s.expected,
          "Unverified with recorded changes • " +
            s.failedWithWrites.base.length +
            " → " +
            s.failedWithWrites.candidate.length,
          "Same reply with different effects • " +
            s.sameReplyDifferentEffects.length +
            (s.sameReplyDifferentEffects.length
              ? " • " + sample(s.sameReplyDifferentEffects)
              : ""),
        ]
      : []),
    "Passed on matched trials • baseline → candidate",
    ...s.checks
      .slice(0, 20)
      .map((r) =>
        [
          JSON.stringify(r.name.slice(0, 100)),
          r.basePassed + " → " + r.candidatePassed + " of " + r.matched,
          r.fixed.length + " fixed",
          r.lost.length + " lost",
          r.lost.length && sample(r.lost),
        ]
          .filter(Boolean)
          .join(" • "),
      ),
    ...(!s.checks.length ? ["No scored checks."] : []),
    "Only trials with the check on both sides count. Use --json for all checks and trial indexes.",
  ].join("\n");
}
