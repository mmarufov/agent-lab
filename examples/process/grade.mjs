import { readFileSync } from "node:fs";

const { source, labels, answer, tools } = JSON.parse(readFileSync(0, "utf8"));
const match = /^L(\d{4}) (STATE [a-z]+)$/.exec(answer);
const line = Number(match?.[1]);
const tool = tools.find(t => !t.error && t.result.split(/\r?\n/).includes(answer));
const correct = match?.[2] === labels.state;
const citations = Boolean(match && tool && source.split(/\r?\n/)[line - 1] === answer && line === labels.line);
const format = Boolean(match);
console.log(JSON.stringify({
  correct, citations, format, abstained: answer === "unknown",
  unsupported: answer !== "unknown" && (!correct || !citations),
  checks: [
    { name: "outcome", pass: correct, detail: "Latest authoritative state" },
    { name: "evidence", pass: citations, detail: "Exact state transition in the source and tool result" },
    { name: "format", pass: format, detail: "One numbered state line" },
  ],
  refs: citations ? [{ line, quote: match[2], toolId: tool.id }] : [],
}));
