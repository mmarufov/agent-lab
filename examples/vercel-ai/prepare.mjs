import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const read = name => readFileSync(new URL(name, import.meta.url), "utf8");

// The sandbox takes one ES module. Inline identical snapshot data in both
// arms of each comparison. The second study uses a new set of PRs.
export function entries(followUp = false) {
  const original = read("checks.mjs");
  const reader = followUp
    ? read("follow-up/pulls.mjs") + original.slice(original.indexOf("\nexport function checks"))
    : original;
  const full = read("agent.mjs").replace('import { checks } from "./checks.mjs";', reader);
  const projected = full.replace("    checks: tool({", "    checks: tool({\n      toModelOutput,")
    + "\n" + read("project.mjs");
  if (!followUp) return { base: full, candidate: projected };
  const filtered = projected.replace("output.map(", "output.filter(row => row.required && row.current).map(");
  return { base: projected, candidate: filtered };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , target, option] = process.argv;
  if (!target || (option && option !== "--follow-up")) {
    throw Error("Use: node prepare.mjs DIRECTORY [--follow-up]");
  }
  const { base, candidate } = entries(Boolean(option));
  const file = "agent-lab.cases.json";
  const suite = read(option ? "follow-up/" + file : file);
  for (const [name, body] of [["agent.mjs", base], ["candidate.mjs", candidate], [file, suite]]) {
    writeFileSync(join(target, name), body, { flag: "wx" });
  }
}
