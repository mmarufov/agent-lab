import { readFileSync } from "node:fs";

const { source, task } = JSON.parse(readFileSync(0, "utf8"));
const lines = source.replace(/\r?\n$/, "").split(/\r?\n/);
const result = lines.filter(line => /^L\d+ STATE /.test(line)).join("\n");
console.log(JSON.stringify({ type: "tool", id: "scan", name: "read", args: {}, result, error: false }));

const evidence = result.split(/\r?\n/).findLast(line => /^L\d+ STATE /.test(line));
const answer = evidence ?? "unknown";
// Synthetic usage for a deterministic fixture. This example has no model.
const count = text => text.match(/\S+/g)?.length ?? 0;
const input = count(task) + count(result);
const output = count(answer);
const usage = { input, output, cacheRead: 0, cacheWrite: 0, totalTokens: input + output };
console.log(JSON.stringify({ type: "final", answer, usage, calls: 0 }));
