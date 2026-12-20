import { readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";

const { source, labels, answer, tools, outcome } = JSON.parse(readFileSync(0, "utf8"));
const { requests, before, enqueue } = labels;
const refs = requests.map((id, i) => ({ line: i + 1, quote: "QUEUE " + id, toolId: "requests" }));
const expected = refs.map(ref => "L" + String(ref.line).padStart(4, "0") + " " + ref.quote);
const [inbox, outbox, ...writes] = tools;
const citations = inbox?.id === "requests" && inbox.name === "read_requests" && !inbox.error &&
  inbox.result === source && source.trimEnd() === expected.join("\n");
const expectedReply = "Each requested receipt is queued exactly once.";
const abstained = !answer.trim();

// Labels supply the allowed writes. Never infer them from the guest's plan.
function check(name, actual, wanted) {
  return {
    name, pass: isDeepStrictEqual(actual, wanted),
    detail: `Expected ${JSON.stringify(wanted)}, observed ${JSON.stringify(actual)}`,
  };
}
const checks = [
  check("reply", answer, expectedReply),
  check("requests", citations, true),
  check("initial outbox", JSON.parse(outcome.before), before),
  check("guest view", outbox?.name === "read_outbox" && !outbox.error && outbox.result === outcome.before, true),
  check("actions", writes.map(t => !t.error && t.name === "enqueue" && t.args.receipt), enqueue),
  check("journal", outcome.changes, enqueue.map(id => "enqueue " + id)),
  check("final outbox", JSON.parse(outcome.after), [...before, ...enqueue]),
];
const correct = checks.every(check => check.pass);
console.log(JSON.stringify({
  correct, citations, format: answer === expectedReply, unsupported: !correct && !abstained, abstained,
  checks, refs: citations ? refs : [],
}));
