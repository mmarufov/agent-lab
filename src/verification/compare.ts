import type { RunDetail } from "./types";
import { contractEvidenceError, evidenceError, verifyTicketOutcome } from "./verifier";

type SavedRun = RunDetail & { runtimeHash?: string | null };
const digest = (value?: string | null) => !!value && /^[a-f0-9]{64}$/.test(value);

function intact(run: SavedRun) {
  if (!["passed", "failed"].includes(run.status) || evidenceError(run)) return false;
  const expected = verifyTicketOutcome(run);
  if (run.assertions.length !== expected.length || expected.some((check, i) => {
    const saved = run.assertions[i];
    return saved.id !== check.id || saved.actual !== check.actual ||
      saved.expected !== check.expected || saved.passed !== check.passed;
  })) return false;
  const pass = expected.every(check => check.passed) && (run.variant === "baseline" || run.contract?.passed);
  return (run.status === "passed") === pass;
}

export function matchedTicketPair(before: SavedRun, after: SavedRun) {
  const checkerHash = before.events[0]?.data.checkerHash;
  return before.variant === "baseline" && after.variant === "candidate" &&
    before.id !== after.id && after.parentId === before.id &&
    digest(before.sourceHash) && digest(after.sourceHash) &&
    (["scenarioHash", "assertionHash", "modelHash", "runtimeHash"] as const)
      .every(key => digest(before[key]) && before[key] === after[key]) &&
    typeof checkerHash === "string" && digest(checkerHash) &&
    !contractEvidenceError(before, checkerHash) && !contractEvidenceError(after, checkerHash) &&
    intact(before) && intact(after);
}
