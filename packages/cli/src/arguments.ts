import { parseArgs } from "node:util";
import { commands } from "./help";

const options = {
  help: { type: "boolean", short: "h" },
  apply: { type: "string" },
  draft: { type: "string" }, plan: { type: "boolean" },
  validation: {type: "string"}, run: {type: "boolean"},
  upgrade: { type: "boolean" }, preview: { type: "boolean" },
  target: { type: "string" }, "continue-from": { type: "string" },
  base:{type:"string"}, framework: {type:"string"}, port:{type:"string"}, objective:{type:"string"}, candidate:{type:"string"}, hypothesis:{type:"string"},
  bundle:{type:"string"}, release:{type:"boolean"}, junit:{type:"string"},
  effects: { type: "boolean" }, reason: { type: "string" }, name: { type: "string" }, model: { type: "string" }, "max-tokens": { type: "string" },
  entry: { type: "string" }, skills: { type: "boolean" }, "max-attempts": { type: "string" },
  config: { type: "string" }, split: { type: "string" }, variant: { type: "string" },
  case: { type: "string" }, resume: { type: "string" }, out: { type: "string" },
  "pause-file": { type: "string" },
  require: { type: "string", multiple: true },
  json: { type: "boolean" }, jsonl: { type: "boolean" },
} as const;

type Flag = keyof typeof options;
type Grammar = { count: number[]; flags: Flag[] };
const connection: Flag[] = ["name", "entry", "framework", "model", "port", "candidate", "hypothesis", "objective", "skills"];
const limits: Flag[] = ["max-attempts", "max-tokens"];
const collection: Flag[] = ["config", "entry", "split", "resume", "pause-file", "jsonl", ...limits];
const grammar: Record<string, Grammar> = {
  usage: { count: [1, 2], flags: [] },
  share: { count: [1], flags: ["out"] },
  "clean-logs": { count: [1], flags: ["apply"] },
  uninstall: { count: [0], flags: ["apply"] },
  install: { count: [0], flags: ["preview", "upgrade"] },
  "verify-fix": { count: [1], flags: ["case", "require", "validation", "plan", "config", "run", "bundle", "entry", "resume", "jsonl", "out", "draft", "target", ...limits] },
  triage: { count: [1, 2], flags: ["require"] },
  start: { count: [0], flags: [...connection, ...limits, "jsonl"] },
  cases: { count: [0, 1], flags: ["out"] },
  gate: { count: [0, 1, 2], flags: ["config", "entry", "resume", "base", "candidate", "require", "release", "junit", ...limits] },
  setup: { count: [0], flags: connection },
  iterate: { count: [0], flags: [...collection, "continue-from", "out", "bundle"] },
  review: { count: [1], flags: ["config", "require", "target", "out"] },
  history: { count: [0], flags: ["config", "entry", "out"] },
  decide: { count: [1, 2], flags: [] },
  restore: { count: [1], flags: ["config", "out"] },
  select: { count: [1], flags: ["config", "reason"] },
  abandon: { count: [1], flags: ["config", "reason"] },
  guide: { count: [0, 1], flags: [] },
  demo: { count: [0], flags: ["framework", "bundle", "out"] },
  init: { count: [0, 1], flags: ["effects", "framework"] },
  doctor: { count: [0], flags: ["config", "entry", "split"] },
  run: { count: [0], flags: [...collection, "variant"] },
  checks: { count: [1, 2], flags: ["require"] },
  diagnose: { count: [1], flags: [] },
  inspect: { count: [1], flags: ["case"] },
  pair: { count: [0], flags: collection },
  compare: { count: [2], flags: [] },
  report: { count: [1, 2], flags: ["out"] },
  export: { count: [2], flags: ["out"] },
  "verify-bundle": { count: [1], flags: [] },
};

// Also usable for parse errors when no successful parse result exists.
export function wantsJson(argv: string[]) {
  const i = argv.indexOf("--json");
  const end = argv.indexOf("--");
  return i >= 0 && (end < 0 || i < end);
}

export function argumentsFor(argv: string[]) {
  const [command = "help", ...args] = argv;
  const { values, positionals: ids, tokens } = parseArgs({ args, options, allowPositionals: true, tokens: true });
  const showVersion = ["--version", "-v", "version"].includes(command);
  const showHelp = ["help", "--help", "-h"].includes(command);
  const usage = Object.hasOwn(commands, command) ? commands[command].usage : command;
  const seen = new Set<string>();
  for (const token of tokens) {
    if (token.kind !== "option") continue;
    if ((seen.has(token.name) && token.name !== "require") ||
        (token.value !== undefined && !token.value.trim()))
      throw Error("Invalid option. Usage: " + usage);
    seen.add(token.name);
  }
  seen.delete("json");
  // Help is a separate, explicit invocation. Never turn real operands, a
  // missing value or a literal filename after -- into a successful no-op.
  let topic: string | undefined;
  if (showHelp || showVersion || values.help) {
    if (values.help && !showHelp && !showVersion) seen.delete("help");
    if (seen.size || ids.length > (command === "help" ? 1 : 0))
      throw Error("Use help or version on its own. See agent-lab --help.");
    if (!showVersion) topic = showHelp ? ids[0] ?? "" : command;
  } else {
    if (!Object.hasOwn(grammar, command)) throw Error("Unknown command. See agent-lab --help.");
    const { count, flags } = grammar[command];
    if (!count.includes(ids.length) ||
        [...seen].some(name => !flags.includes(name as Flag)))
      throw Error("Usage: agent-lab " + usage);
  }
  return { command, ids, values, usage, topic, showVersion };
}

export { grammar };
