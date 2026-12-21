import type { Comparison } from "../../contracts/src/experiment";
import { tokenBreakdown, usageTrials } from "../../runner/src/usage";
import { decide } from "../../runner/src/decision";
import { invocation, positional } from "./assets";

const number = (n: number | undefined | null) => n == null ? "unknown" : n.toLocaleString("en-US");
const signed = (n: number) => (n > 0 ? "+" : "") + number(n);
const seconds = (ms: number) => (ms / 1000).toFixed(1) + "s";

export function usageSummary(c: Comparison) {
  const usage = tokenBreakdown(c);
  const { base, candidate, quality, changePercent, expected } = usage;
  // Avoid rounding both sides of a short comparison to the same value.
  const elapsed = Math.min(base.elapsedMs, candidate.elapsedMs) < 1000 ||
    (base.elapsedMs !== candidate.elapsedMs && seconds(base.elapsedMs) === seconds(candidate.elapsedMs))
    ? (ms: number) => number(ms) + " ms" : seconds;
  const pairs = quality.scored + "/" + expected;
  const label = changePercent === null ? "" : changePercent === 0 ? "   unchanged" :
    "   " + Math.abs(changePercent).toFixed(1) + "% " + (changePercent < 0 ? "fewer" : "more");
  const values = (title: string, left?: number, right?: number) =>
    title.padEnd(17) + number(left).padStart(10) + "  →  " + number(right).padStart(10);
  const rows = [
    "Verified answers " + quality.base + " → " + quality.candidate +
      "   " + pairs + " pairs scored   " + quality.wins + " fixed   " + quality.losses + " lost",
    "",
    "                   Baseline     Candidate",
    values("Total tokens", base.total?.totalTokens, candidate.total?.totalTokens) + label,
    ...(base.first && candidate.first && (base.calls > base.attempts || candidate.calls > candidate.attempts)
      ? [values("  First calls", base.first.totalTokens, candidate.first.totalTokens),
        values("  Later calls", base.later?.totalTokens, candidate.later?.totalTokens)] : []),
    values("Model calls", base.calls, candidate.calls),
    "Elapsed time     " + elapsed(base.elapsedMs).padStart(10) +
      "  →  " + elapsed(candidate.elapsedMs).padStart(10),
  ];
  if (usage.delta === null) rows.push("Totals cover recorded attempts. Missing usage or unscored pairs prevent a comparison.");
  if (quality.losses) rows.push("Review lost passes before accepting any savings.");
  return { usage, rows };
}

export function usageCommand(c: Comparison, bundle?: string) {
  const { usage, rows } = usageSummary(c);
  const trials = usageTrials(c);
  const selection = decide(c).action;
  const source = usage.measurement === "fixture" ? "synthetic units" : usage.measurement + " usage";
  const biggest = trials.filter(t => t.delta !== null && t.delta !== 0).slice(0, 5);
  const text = [
    "Token breakdown • " + source + " • " + c.base.manifest.split,
    ...rows,
    ...(biggest.length ? ["", "Largest changes by trial", ...biggest.map(t =>
      t.caseId + " / " + t.trial + "    " + signed(t.delta!) + " tokens    " + t.outcome)] : []),
    "", "Local baseline decision • " + selection,
    ...(bundle ? ["Inspect the evidence with " + invocation + " report " + positional(bundle) + " --out review.html"] : []),
  ].join("\n");
  return { result: { id: c.id, ...usage, selection, trials }, text, exitCode: 0 };
}
