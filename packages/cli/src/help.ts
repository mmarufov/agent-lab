import topics from "./topics.json";

type Command = { usage: string; summary: string; example: string };

const connection = "[--name NAME] [--entry FILE] [--framework SDK] [--model MODEL] [--port N] [--candidate FILE --hypothesis TEXT] [--objective reliability|efficiency] [--skills]";

export const commands: Record<string, Command> = {
  install: {usage:"install",summary:"Install project skills and a local copy of the packaged CLI without executing an agent.",example:"install"},
  start: {usage:"start "+connection+" [--jsonl]", summary:"Measure a new snapshot on dev. Add a candidate for a report and bundle.", example:'start --entry agent.mjs --candidate fix.mjs --hypothesis "Handle retries"'},
  cases: {usage:"cases [INPUT] [--out FILE]", summary:"Discover JSON or JSONL examples, or turn verified dev traces into a draft.",example:"cases evals.jsonl --out agent-lab.cases.json"},
  gate: {usage:"gate (--config FILE [--entry FILE] | BASE_ID CANDIDATE_ID | BUNDLE) [--base FILE] [--candidate FILE] [--require NAME]... [--release] [--junit FILE]",summary:"Fail CI on any incorrect candidate, missing evidence or failed required check.",example:"gate evidence --require authorized --release --junit results.xml"},
  setup: { usage: "setup "+connection, summary: "Find a project or prepare a standalone agent. No login or execution.", example: "setup --skills" },
  iterate: { usage: "iterate [--config FILE] [--entry FILE] [--split NAME] [--max-attempts N] [--max-tokens N] [--resume ID] [--pause-file FILE] [--out FILE] [--bundle DIR] [--jsonl]", summary: "Test a change against the current local baseline and save the decision.", example: "iterate --split dev --out review.html" },
  history: { usage: "history [--config FILE] [--out FILE]", summary: "Verify saved iterations, versions, failures and the current baseline.", example: "history --out history.html" },
  decide: { usage: "decide BASE_ID CANDIDATE_ID | BUNDLE", summary: "Assess a comparison offline against promotion rules. No history changes.", example: "decide evidence" },
  restore: { usage: "restore VERSION_OR_CANDIDATE_ID [--config FILE] --out FILE", summary: "Recover exact source bytes to a new file. Includes rejected candidates.", example: "restore v1 --out original.mjs" },
  select: { usage: "select VERSION [--config FILE] [--reason TEXT]", summary: "Move the local baseline to an accepted version without changing source.", example: "select v1" },
  abandon: { usage: "abandon BASE_ID [--config FILE] [--reason TEXT]", summary: "Close a stopped iteration, preserving its evidence. Does not stop a process.", example: "abandon exp-…" },
  guide: { usage: "guide [TOPIC]", summary: "Read a short offline guide or the complete manual.", example: "guide beta" },
  demo: { usage: "demo [--out FILE]", summary: "Verify the recorded process fixture offline. Optionally write HTML.", example: "demo --out demo.html" },
  init: { usage: "init [--effects | --framework SDK] [DIR]", summary: "Start a process example or test SQLite writes with --effects.", example: "init warehouse" },
  doctor: { usage: "doctor [--config FILE] [--entry FILE] [--split NAME]", summary: "Check Node 24 and, with --config, the selected split, files and runtime.", example: "doctor --config lab.json" },
  run: { usage: "run --variant base|candidate [--config FILE] [--entry FILE] [--split NAME] [--resume ID] [--pause-file FILE] [--jsonl]", summary: "Execute one arm on development tasks. For final use pair --split final.", example: "run --variant base" },
  checks: { usage: "checks BASE_ID CANDIDATE_ID | BUNDLE [--require NAME]...", summary: "Compare verifier checks and find identical replies with different effects.", example: "checks evidence --require journal --json" },
  diagnose: { usage: "diagnose ID", summary: "Find costly or failed trials, repeated context and unchanged results.", example: "diagnose exp-… --json" },
  inspect: { usage: "inspect ID [--case NAME]", summary: "Read a local run. Choose a case for answers, tool results and citations.", example: "inspect exp-… --case dispatch" },
  pair: { usage: "pair [--config FILE] [--entry FILE] [--split NAME] [--resume ID] [--pause-file FILE] [--jsonl]", summary: "Interleave both variants and decide. Defaults to lab.json and dev.", example: "pair --config lab.json --split dev" },
  compare: { usage: "compare BASE_ID CANDIDATE_ID", summary: "Check identities, coverage, outcomes and usage from saved runs.", example: "compare exp-… exp-… --json" },
  report: { usage: "report BASE_ID CANDIDATE_ID | BUNDLE --out FILE", summary: "Write offline HTML from local IDs or a verified bundle.", example: "report evidence --out report.html" },
  export: { usage: "export BASE_ID CANDIDATE_ID --out DIR", summary: "Export a local comparison. Review sources and answers before sharing.", example: "export exp-… exp-… --out evidence" },
  "verify-bundle": { usage: "verify-bundle DIR", summary: "Check a bundle offline and recompute the result.", example: "verify-bundle evidence" },
};

export const ticketHelp: Record<string, string> = {
  verify: "verify [scenario.json] [--tool FILE] | verify --candidate ID",
  repair: "repair FAILED_ID",
  replay: "replay BASE_ID FILE",
  compare: "compare BASE_UUID CANDIDATE_UUID",
  recover: "recover RUN_ID",
};
export const investigationHelp: Record<string, string> = {
  init: "init", migrate: "migrate", inspect: "inspect TRIAL_UUID", promote: "promote TRIAL_UUID",
  run: "run ID|latest", evaluate: "evaluate ID|latest", review: "review ID|latest", coverage: "coverage ID|latest",
};

export function help(command: string, repo: boolean) {
  const legacy = repo ? [ticketHelp, investigationHelp].filter(group => Object.hasOwn(group, command))
    .map(group => "Repository only: pnpm lab " + group[command] + " [--json]") : [];
  if (command) {
    if (!Object.hasOwn(commands, command)) {
      if (legacy.length) return legacy.join("\n");
      throw new Error("Unknown command. See agent-lab --help.");
    }
    const { usage, summary, example } = commands[command];
    const policy = ["pair", "compare", "iterate", "decide"].includes(command) ? [
      "By default, adoption requires at least 25% fewer tokens per verified result.",
      'Set "objective": "reliability" in the config before running for a different test.',
      "It requires at least 20% more verified answers, no lost verified pairs, and no",
      "drop in correct answers. Unsupported counts must fall or stay at zero.",
      "Total tokens and elapsed time may each increase by at most 10%.",
      "Both objectives require locked final provider evidence, a positive lower",
      "interval bound and no task regression or new unsupported claim.",
      "See agent-lab guide for scoring, recovery and exit codes.",
    ] : command === "doctor" ? [
      "For the final split, set the top-level lock to the reviewed candidate SHA-256.",
      "Check with shasum -a 256 FILE. See agent-lab guide.",
    ] : [];
    if(command==="guide") policy.push("Topics • "+topics.join(", "));
    if (["setup","start","init"].includes(command)) policy.push(
      "SDK choices • langgraph, openai-agents, vercel-ai. For the calendar use init --framework openclaw.",
      "Use a fresh directory for init. It does not install packages or start a model."
    );
    if (["setup","start"].includes(command)) policy.push(
      "Project inputs • agent-lab.cases.json and one ESM module or prompt.txt.",
      "Use cases to prepare labeled examples. SDK and prompt runs require local Ollama.",
      "Use --skills to install project recipes. A packaged CLI also saves a project-local executable.",
      command==="start" ? "Executes only a new snapshot on dev. No reuse of existing adapters. Use iterate for subsequent changes." :
      "Copies inputs without running code. Review the generated verifier before drawing conclusions."
    );
    if(command==="cases") policy.push(
      "Preview without --out. Supply independent reference strings in expected or supported reference_outputs fields.",
      "For missing labels, save to agent-lab.cases.draft.json and review locally. Drafts exit 2."
    );
    if(command==="gate") policy.push(
      "Use --config for a fresh dev comparison of the two configured files, or supply saved IDs or a bundle to verify offline.",
      "Use --base FILE and --candidate FILE to require the current files to match the tested versions byte-for-byte.",
      "Default checks paired coverage, verification, format, unsupported results and every --require on every trial.",
      "Dev tests can pass. --release also requires eligibility for local promotion on locked final evidence.",
      "Exit 0 pass, 1 failure, 2 unknown or error. Synthetic fixtures cannot pass. Never deploys."
    );
    if (command === "checks") policy.push(
      "Repeat --require NAME to require several checks. Names must match the verifier exactly.",
      "Exit 0 if each required check passes on every candidate and was scored on both sides,",
      "1 for observed failures, 2 for missing evidence or errors. No history changes.",
      "Without --require this is a diagnostic. Use decide for the overall assessment."
    );
    if (["iterate", "decide"].includes(command)) policy.push(
      "For automatic local promotion use trusted final measurements, at least two groups",
      "and two trials, no lost matches, and at most +10% total tokens and elapsed time.",
      "Start with iterate on dev. Use --split final with that exact change for confirmation.",
      "--max-tokens pauses between attempts. A running attempt can cross the token budget.",
      "Use iterate on fresh groups. Development, unmetered and fixture data cannot advance a version.",
      "Exit 0 promote, 1 reject, 2 hold or error. No deployment or source replacement."
    );
    return [summary, "Usage: agent-lab " + usage + " [--json]", "Example: agent-lab " + example, ...policy, ...legacy].join("\n");
  }
  return [
    "Agent Lab • Test whether an agent change saves tokens or improves reliability.",
    "Your project: agent-lab install",
    "Find examples: agent-lab cases",
    "Measure a labeled project: agent-lab start --entry agent.mjs",
    "Short guides: agent-lab guide beta • agent-lab guide effects • agent-lab guide frameworks",
    "Start offline: agent-lab demo --out demo.html",
    "Check actual writes: agent-lab init --effects outbox",
    "Try a fresh run: agent-lab init warehouse && cd warehouse && agent-lab pair",
    "",
    ...Object.entries(commands).map(([name, c]) => "  " + name.padEnd(16) + c.summary),
    "",
    "Use COMMAND --help for examples, --json for one result, --jsonl for progress on stderr.",
    "Exit 0 success, 1 failed check or trade-off, 2 invalid or inconclusive.",
    ...(repo ? [
      "", "Repository commands • pnpm lab (experimental)",
      "  Tickets: " + Object.keys(ticketHelp).join(", ") + " (compare uses UUIDs)",
      "  Investigations: " + Object.values(investigationHelp).join(", "),
      "  Use init DIR for the process example. Bare pnpm lab init creates a database trial.",
    ] : []),
  ].join("\n");
}
