import { readFileSync } from "node:fs";

const { source, queued } = JSON.parse(readFileSync(0, "utf8"));
const requests = source.trimEnd().split("\n").map(line => line.split(" ")[2]);
const enqueue = [...new Set(requests)].filter(id => !queued.includes(id));
const answer = "Each requested receipt is queued exactly once.";
console.log(JSON.stringify({ enqueue, answer }));
