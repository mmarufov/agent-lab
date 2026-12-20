// Run from the curator's private cache. Key from stdin. No calls to GitHub.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { open, seal, secret } from "./collect.mjs";
import { checkReference } from "./reference.mjs";
import { hash, prepare, writeCases } from "./prepare.mjs";

const [action, root, proposal] = process.argv.slice(2);
const key = secret();
const dev = JSON.parse(readFileSync(join(root, "dev.json")));
const read = (file) => readFileSync(join(root, file), "utf8");
const shared = {
  grader: hash(readFileSync(new URL("./grade.mjs", import.meta.url))),
  task: hash(
    readFileSync(new URL("./task.txt", import.meta.url), "utf8").trim(),
  ),
  dev: dev.map((c) => {
    const source = read(c.source),
      labels = read(c.labels);
    checkReference({ source, labels: JSON.parse(labels) });
    return { ...c, source: hash(source), labels: hash(labels) };
  }),
};
if (action === "freeze") {
  const { selection, candidates } = open("selection.bin", key);
  const cases = selection
    .map(({ file, cutoff, labels }) => {
      const { raw, ...meta } = open(file, key);
      const data = prepare(Buffer.from(raw, "base64"), cutoff);
      const expected = cutoff
        ? "insufficient"
        : meta.status === "success"
          ? "healthy"
          : "failed";
      if (
        labels.outcome !== expected ||
        !meta.steps.some(([, status]) => status === meta.status)
      )
        throw Error("Inconsistent job status");
      Object.assign(data.provenance, meta);
      checkReference({ ...data, labels });
      return { ...data, labels };
    })
    .sort((a, b) =>
      hash("lab-ci-v1/" + a.provenance.url).localeCompare(
        hash("lab-ci-v1/" + b.provenance.url),
      ),
    );
  for (const [outcome, n] of [
    ["failed", 12],
    ["healthy", 2],
    ["insufficient", 2],
  ]) {
    if (cases.filter((c) => c.labels.outcome === outcome).length !== n)
      throw Error("Wrong stratum size");
  }
  if (
    dev.length !== 8 ||
    cases.length !== 16 ||
    new Set([
      ...shared.dev.map((d) => d.source),
      ...cases.map((c) => hash(c.source)),
    ]).size !== 24
  )
    throw Error("Duplicate or missing input");
  for (const field of ["repo", "sha", "url", "rawHash"]) {
    if (new Set(cases.map((c) => c.provenance[field])).size !== 16)
      throw Error("Duplicate " + field);
  }
  cases.forEach((c, i) => {
    c.id = c.group = "job-" + String(i + 1).padStart(2, "0");
  });
  const frozen = { shared, cases, candidates };
  seal("holdout.bin", key, frozen);
  const receipt = {
    ...shared,
    holdout: hash(JSON.stringify(frozen)),
    ciphertext: hash(readFileSync("holdout.bin")),
  };
  writeFileSync(
    join(root, "receipt.json"),
    JSON.stringify(receipt, null, 2) + "\n",
    { flag: "wx", mode: 0o600 },
  );
  console.log(receipt.holdout);
} else if (action === "release") {
  if (!/^[a-f0-9]{64}$/.test(proposal))
    throw Error("Record selected candidate SHA-256 first");
  const receipt = JSON.parse(read("receipt.json"));
  const frozen = open("holdout.bin", key);
  if (
    hash(readFileSync("holdout.bin")) !== receipt.ciphertext ||
    hash(JSON.stringify(frozen)) !== receipt.holdout ||
    JSON.stringify(shared) !== JSON.stringify(frozen.shared)
  )
    throw Error("Freeze mismatch");
  writeFileSync(
    join(root, "release.json"),
    JSON.stringify({ proposal, holdout: receipt.holdout }) + "\n",
    { mode: 0o600, flag: "wx" },
  );
  writeCases(root, "final", frozen.cases);
  writeFileSync(
    join(root, "selection-audit.json"),
    JSON.stringify(frozen.candidates, null, 2) + "\n",
    { mode: 0o600 },
  );
} else throw Error("Expected freeze or release");
