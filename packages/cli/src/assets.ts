import { relative } from "node:path";

// Replaced by esbuild only in the distributed executable. In the source
// checkout load the same assets directly so edits need no rebuild.
declare const __AGENT_LAB_ASSETS__: Readonly<Record<string, string>>;
export const embedded = typeof __AGENT_LAB_ASSETS__ === "undefined" ? undefined : __AGENT_LAB_ASSETS__;

// Only suggest known project-local launchers when they started this process.
// Never print an arbitrary executable path or select a different local binary.
export function commandFor(entry: string) {
  switch (entry.replaceAll("\\", "/")) {
    case "packages/cli/dist/agent-lab.mjs": return "node packages/cli/dist/agent-lab.mjs";
    case "agent-lab.mjs": return "node ./agent-lab.mjs";
    case ".agent-lab/bin/agent-lab.mjs": return "node .agent-lab/bin/agent-lab.mjs";
    case "node_modules/.bin/agent-lab": return "./node_modules/.bin/agent-lab";
    default: return "agent-lab";
  }
}
export const invocation = embedded && process.argv[1]
  ? commandFor(relative(process.cwd(), process.argv[1]))
  : "agent-lab";

export function shellArg(value: string) {
  return /^[A-Za-z0-9._/-]+$/.test(value) ? value : "'" + value.replaceAll("'", `'"'"'`) + "'";
}

// A quoted leading dash is still an option to parseArgs. Join it with "=".
export function positional(value: string) {
  return shellArg(value.startsWith("-") ? "./" + value : value);
}

export function option(name: string, value: string) {
  return " --" + name + (value.startsWith("-") ? "=" : " ") + shellArg(value);
}
