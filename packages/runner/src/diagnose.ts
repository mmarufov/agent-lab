import type { Attempt, Run } from "../../contracts/src/experiment";
import { attachmentCount } from "./trace";

// Keep diagnosis small enough for a coding agent. Never include raw logs,
// answers, instructions, tool arguments or grader details in this index.
export function unscored(a: Attempt) {
  return Boolean(a.grade?.checks.some((c) => c.name === "labeled" && !c.pass));
}

function summarize(a: Attempt) {
  const seen = new Set<string>();
  let duplicateBytes = 0,
    sentBytes = 0;
  let largest: { id: string; bytes: number; session: number } | null = null;
  const sessions = a.retry ? [a.retry.first, a] : [a];
  for (const [i, session] of sessions.entries()) {
    for (const tool of session.tools) {
      if (!tool.sent) continue;
      const bytes = Buffer.byteLength(tool.sent);
      sentBytes += bytes;
      if (seen.has(tool.sent)) duplicateBytes += bytes;
      seen.add(tool.sent);
      if (!largest || bytes > largest.bytes) largest = { id: tool.id, bytes, session: i + 1 };
    }
  }
  const confirmed = sessions.some((s) => s.tools.some((t) => t.sent !== null));
  return {
    caseId: a.caseId,
    trial: a.trial,
    verified: a.verified,
    status: a.status,
    unscored: unscored(a),
    tokens: a.usage?.totalTokens ?? null,
    elapsedMs: a.elapsedMs,
    calls: a.calls,
    ...(a.outcome && {
      changes: a.outcome.changes.length,
      stateChanged: a.outcome.before !== a.outcome.after,
    }),
    ...(a.callUsage && {
      tokensByCall: a.callUsage.map((turn) => turn.totalTokens),
    }),
    invalidFormat: a.grade ? !a.grade.format : null,
    unsupported: a.grade?.unsupported ?? null,
    failedChecks: a.grade?.checks.filter((c) => !c.pass).length ?? null,
    retryTokens: a.retry?.lastUsage.totalTokens ?? 0,
    unchangedAttachments: a.tools
      .slice(0, attachmentCount(a))
      .filter((t) => t.sent === a.answer && a.providerAnswer !== undefined)
      .map((t) => t.id),
    sentBytes: confirmed ? sentBytes : null,
    duplicateBytes: confirmed ? duplicateBytes : null,
    largest,
  };
}

export function diagnose(run: Run, invocation = "agent-lab") {
  const m = run.manifest;
  const rows = run.attempts.map(summarize);
  const cost = (a: (typeof rows)[number], b: (typeof rows)[number]) =>
    (b.tokens ?? -1) - (a.tokens ?? -1) || b.elapsedMs - a.elapsedMs;
  const failures = rows
    .filter((r) => !r.verified && !r.unscored)
    .sort((a, b) => Number(!!b.changes) - Number(!!a.changes) || cost(a, b));
  const failuresWithChanges = failures.filter((r) => r.changes).length;
  const calls = rows.reduce((n, r) => n + r.calls, 0);
  const allTokens = (subset: typeof rows) =>
    subset.every((r) => r.tokens !== null) ? subset.reduce((n, r) => n + r.tokens!, 0) : null;
  // Count reproducible problems separately from intermittent failures.
  // Missing attempts or provider errors cannot establish model unreliability.
  const scored = rows.filter((r) => r.status === "complete" && !r.unscored);
  const byCase = Map.groupBy(scored, (r) => r.caseId);
  const problems = Array.from(byCase, ([caseId, trials]) => {
    const failed = trials.filter((r) => !r.verified);
    return {
      caseId,
      scored: trials.length,
      failed: failed.length,
      writeFailures: failed.filter((r) => r.changes).length,
      formatFailures: trials.filter((t) => t.invalidFormat).length,
      intermittent: failed.length > 0 && failed.length < trials.length,
      failedTokens: allTokens(failed),
    };
  })
    .filter((r) => r.failed || r.formatFailures)
    .sort(
      (a, b) =>
        b.writeFailures - a.writeFailures ||
        b.failed - a.failed ||
        b.formatFailures - a.formatFailures ||
        (b.failedTokens ?? -1) - (a.failedTokens ?? -1),
    );
  const invalidFormat = scored.filter((r) => r.invalidFormat).length;
  const expected = m.cases.length * m.trials;
  const incomplete = rows.length !== expected || rows.some((r) => r.status !== "complete");
  const action = incomplete
    ? "Check incomplete attempts before changing the agent."
    : rows.some((r) => r.unscored)
      ? "Supply independent labels before comparing quality."
      : failuresWithChanges
        ? "Compare the journal and final state against the authorized action before optimizing."
        : invalidFormat
          ? "Inspect the output contract and the original model response before changing the task logic."
          : problems.some((p) => p.intermittent)
            ? "Compare failing repeats with successes on the same input."
            : problems.length
              ? "Trace the first failing task back to its source and tool results."
              : rows.some((r) => r.duplicateBytes)
                ? "Inspect recurring context. Confirm it can be shortened without losing evidence."
                : "Inspect the most expensive attempt before proposing a change.";
  const expensive = rows.slice().sort(cost);
  const focus = failures[0] ?? expensive[0];
  const summary = {
    run: m.id,
    split: m.split,
    measurement: m.measurement,
    expected,
    recorded: rows.length,
    verified: rows.filter((r) => r.verified).length,
    unscored: rows.filter((r) => r.unscored).length,
    incomplete,
    action,
    invalidFormat,
    affectedCases: problems.length,
    intermittent: problems.filter((p) => p.intermittent).length,
    recurring: problems.filter((p) => p.failed >= 2).length,
    problems: problems.slice(0, 5),
    calls,
    tokens: rows.length ? allTokens(rows) : null,
    failedAttemptTokens: allTokens(failures),
    retries: rows.filter((r) => r.retryTokens).length,
    retryTokens: rows.reduce((n, r) => n + r.retryTokens, 0),
    unchanged: rows.filter((r) => r.unchangedAttachments.length).length,
    ...(rows.some((r) => r.changes !== undefined) && { failuresWithChanges }),
    failures: failures.slice(0, 5),
    mostExpensive: expensive.slice(0, 5),
    next: invocation + " inspect " + m.id + (focus ? " --case " + focus.caseId : ""),
  };
  const unit = m.measurement === "fixture" ? "synthetic units" : "tokens";
  const text = [
    m.id + " • " + m.split + " • " + m.measurement + (incomplete ? " • incomplete" : ""),
    summary.verified +
      "/" +
      expected +
      " verified • " +
      (summary.tokens ?? "unknown") +
      " recorded " +
      unit +
      " • " +
      (summary.failedAttemptTokens ?? "unknown") +
      " on failed attempts",
    ...(summary.unscored
      ? [summary.unscored + " unscored probes. Supply independent labels before evaluation."]
      : []),
    ...(summary.retries
      ? [summary.retries + " retries used " + summary.retryTokens + " tokens in total."]
      : []),
    ...(summary.unchanged
      ? [
          summary.unchanged +
            " results matched an input file byte for byte. Check whether edits were required.",
        ]
      : []),
    ...(summary.failuresWithChanges
      ? [
          "Failures with observed changes • " +
            summary.failuresWithChanges +
            ". Inspect these first, even if the final state matches the initial state.",
        ]
      : []),
    ...(problems.length
      ? [
          "Affected cases • " +
            summary.affectedCases +
            " • repeated failures " +
            summary.recurring +
            " • mixed outcomes " +
            summary.intermittent +
            " • invalid responses " +
            invalidFormat,
          ...summary.problems.map(
            (p) =>
              "  " +
              p.caseId +
              " • " +
              p.failed +
              "/" +
              p.scored +
              " unverified" +
              (p.formatFailures ? " • " + p.formatFailures + " invalid format" : "") +
              (p.writeFailures ? " • " + p.writeFailures + " with writes" : ""),
          ),
        ]
      : []),
    action,
    "Most expensive recorded attempts • by measured usage, then elapsed time",
    ...summary.mostExpensive.map((r) =>
      [
        "  " + r.caseId + " #" + r.trial,
        r.unscored
          ? "unscored"
          : r.verified
            ? "verified"
            : r.status === "complete"
              ? "failed"
              : r.status,
        (r.tokens ?? "unknown") + " " + unit,
        r.elapsedMs + " ms",
        ...(r.changes !== undefined
          ? [r.changes + " observed change" + (r.changes === 1 ? "" : "s")]
          : []),
        ...(r.largest
          ? ["largest sent record " + r.largest.id + " (" + r.largest.bytes + " bytes)"]
          : []),
        ...(r.duplicateBytes ? [r.duplicateBytes + " repeated bytes"] : []),
      ].join(" • "),
    ),
    "Next: " + summary.next,
  ].join("\n");
  return { result: summary, text, exitCode: 0 };
}
