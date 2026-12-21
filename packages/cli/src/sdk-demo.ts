import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Attempt, Comparison } from "../../contracts/src/experiment";
import { exportBundle } from "../../runner/src/bundle";
import { gate } from "../../runner/src/gate";
import { hash } from "../../runner/src/trace";
import { invocation, positional } from "./assets";
import { outputPath } from "./destinations";
import { recorded, studyNotes } from "./recorded";
import { usageSummary } from "./usage";
import { writeStudy, type Study } from "../../report/src/study";

// Only used for this public case study. Recompute the expected run from the
// original CI rows and check it against the label frozen before inference.
// The independent verifier in examples/vercel-ai also checks those rows
// against the source dataset, outside of Agent Lab.
function checkRows(a: Attempt | null, id: string) {
  const tool = a?.tools.find(t => t.name === "checks");
  if (!tool || tool.error || !tool.sent || "pr-" + tool.args.pr !== id)
    throw Error("Missing CI lookup in the recorded SDK study.");
  const rows: unknown = JSON.parse(tool.sent);
  if (!Array.isArray(rows) || !rows.length || !rows.every(row =>
    Number.isSafeInteger(row.id) && typeof row.current === "boolean" &&
    typeof row.required === "boolean" && typeof row.status === "string"))
    throw Error("Malformed CI lookup in the recorded SDK study.");
  return rows;
}

function validate(c: Comparison) {
  const labels = new Map(c.base.manifest.cases.map(x => [x.id, x.labelsHash]));
  const answers = new Map<string, string>();
  for (const { base, candidate, caseId } of c.pairs) {
    for (const side of [base, candidate]) {
      const checks = checkRows(side, caseId).filter(row => row.current && row.required);
      const block = checks.find(row => row.status !== "completed" || row.conclusion !== "success");
      const expected = block ? "BLOCK " + block.id : "CLEAR";
      if (!checks.length || hash(JSON.stringify({ expected }) + "\n") !== labels.get(caseId) ||
          !side || (side.answer === expected) !== side.verified)
        throw Error("Recorded SDK decision disagrees with its CI checks or frozen label.");
      answers.set(caseId, expected);
    }
  }
  return answers;
}

export async function sdkDemo(assets: string, out?: string, bundle?: string) {
  const report = out ? outputPath(out) : undefined;
  if (bundle && report === outputPath(bundle)) throw Error("Use separate report and bundle paths.");
  const studies: Study[] = [];
  const notes = studyNotes(assets, "vercel-study");
  const lines = [
    "Agent Lab   /   Vercel AI SDK   /   CI triage",
    "Offline replay of local Qwen3 8B runs on fictional CI data.",
    "The agent must clear the change or cite the first blocking check.",
  ];
  const results = [];
  for (const example of [
    { key: "efficiency", title: "Send six fields per check", path: "vercel-study",
      change: "Keep every run in order. Use the SDK’s toModelOutput hook to omit links, timestamps and runner metadata from the model input.",
      finding: "Both versions blocked all four attempts that should have cleared. The agent still saw superseded and optional checks." },
    { key: "reliability", title: "Exclude optional and superseded runs", path: "vercel-study/follow-up",
      change: "Start with the six-field response. Keep only current, required checks. The model still decides whether to block and which run to cite.",
      finding: "The agent correctly chose clear or block on every trial. It twice cited run 3322 instead of the first blocker, queued run 3329." },
  ] as const) {
    const dev = recorded(assets, example.path, "development");
    const final = recorded(assets, example.path, "validation");
    validate(dev);
    const answers = validate(final);
    const release = gate(final, { release: true, require: ["tool:checks", "answer"] }).result;
    const { usage, rows } = usageSummary(final);
    const count = final.base.manifest.cases.length;
    const trials = final.base.manifest.trials;
    const falseBlocks = final.pairs.filter(p => answers.get(p.caseId) === "CLEAR" &&
      p.candidate?.answer.startsWith("BLOCK ")).length;
    const falseClearances = final.pairs.filter(p => answers.get(p.caseId) !== "CLEAR" && p.candidate?.answer === "CLEAR").length;
    const errors = falseBlocks + " false blocks · " + falseClearances + " false clearances";
    const scope = count + " held-out requests × " + trials + " trials";
    lines.push("", (studies.length + 1) + ". " + example.title + "   /   " + scope,
      ...rows, example.finding,
      "Local decision • " + (release.selection === "promote" ? "keep for review" : release.selection) +
      "    Release checks • " + release.status + " (" + release.quality.passed + "/" + final.expected + " passed)");
    studies.push({ ...example, dev, final, answers, release, scope, errors });
    results.push({ key: example.key, development: dev.id, validation: final.id,
      usage, selection: release.selection, release: release.status, falseBlocks, falseClearances });
  }
  lines.push("", "Separate test sets. Compare within each experiment. No live calls during replay.");
  if (bundle) {
    mkdirSync(bundle, { mode: 0o700 });
    writeFileSync(join(bundle, "README.md"), notes, { mode: 0o600, flag: "wx" });
    for (const { key, dev, final } of studies) {
      const path = join(bundle, key);
      mkdirSync(path, { mode: 0o700 });
      exportBundle(dev, join(path, "development"));
      exportBundle(final, join(path, "validation"));
    }
    lines.push("", "Inspect token changes with " + invocation + " usage " + positional(join(bundle, "efficiency", "validation")));
  }
  if (out) {
    await writeStudy(out, studies);
    lines.push("", "Open " + out + " in your browser.");
  } else {
    lines.push("", "See every trial with " + invocation + " demo --framework vercel-ai --out demo.html");
  }
  return {
    result: { recorded: true, framework: "vercel-ai", studies: results, out, bundle },
    text: lines.join("\n"), exitCode: 0,
  };
}
