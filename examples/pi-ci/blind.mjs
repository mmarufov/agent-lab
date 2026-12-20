// Collect answer-only review cards, without model, variant, counts or grades.
import { readFileSync } from "node:fs";
import { hash } from "./prepare.mjs";
const cards = new Map();
for (const path of process.argv.slice(2)) {
  const c = JSON.parse(readFileSync(path, "utf8"));
  for (const { attempts } of [c.base, c.candidate]) {
    for (const { caseId, answer, status } of attempts) {
      // A verifier process can fail after Pi settled. Include a saved
      // answer in the blind review without changing its recorded status.
      if (status !== "complete" && !(status === "error" && answer?.trim()))
        continue;
      const id = hash(JSON.stringify([caseId, answer])).slice(0, 16);
      cards.set(id, { id, caseId, answer });
    }
  }
}
console.log(
  JSON.stringify(
    [...cards.values()].sort((a, b) => a.id.localeCompare(b.id)),
    null,
    2,
  ),
);
