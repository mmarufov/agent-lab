// Cheap development-only retrieval control. Measures availability, never diagnosis accuracy.
import { readFileSync } from "node:fs";
import { join } from "node:path";
const root = process.argv[2];
const read = (file) => readFileSync(join(root, file), "utf8");
for (const c of JSON.parse(read("dev.json"))) {
  if (c.split !== "dev") throw Error("Expected development data only");
  const lines = read(c.source).trimEnd().split("\n");
  const labels = JSON.parse(read(c.labels));
  const selected = new Set();
  lines.forEach((line, i) => {
    if (/\b(error|failed|failure|panic|fatal|exception)\b/i.test(line)) {
      for (
        let n = Math.max(0, i - 2);
        n <= Math.min(lines.length - 1, i + 2);
        n++
      )
        selected.add(n + 1);
    }
  });
  const facts = labels.facts.filter((f) =>
    f.any.some(([n]) => selected.has(n)),
  );
  console.log(
    JSON.stringify({
      id: c.id,
      lines: lines.length,
      shown: selected.size,
      available: facts.length,
      required: labels.facts.length,
    }),
  );
}
