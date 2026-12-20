import { grade } from "./grade.mjs";
import { idFor } from "./prepare.mjs";

export function checkReference({ source, labels }) {
  const evidence = labels.facts.map(({ any: [[n, quote]] }) => ({
    line: idFor(n),
    quote,
  }));
  const answer = JSON.stringify({ outcome: labels.outcome, evidence });
  const tools = [
    {
      id: "reference",
      name: "read",
      args: { path: "ci.log" },
      error: false,
      result: source,
      sent: source,
    },
  ];
  const result = grade({ answer, source, tools, labels });
  if (
    !result.correct ||
    !result.format ||
    !result.citations ||
    result.unsupported
  )
    throw Error("Reference failed: " + JSON.stringify(result.checks));
  return answer;
}
