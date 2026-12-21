import topics from "./topics.json";

type Command = { usage: string; summary: string; example: string };

const connection = "[--name NAME] [--entry FILE] [--framework SDK] [--model MODEL] [--port N] [--candidate FILE --hypothesis TEXT] [--objective reliability|efficiency] [--skills]";

export const commands: Record<string, Command> = {
  usage: { usage: "usage BUNDLE | BASE_ID CANDIDATE_ID", summary: "Compare token use by model call and find which trials changed most.", example: "usage evidence --json" },
  share: { usage: "share BUNDLE [--out FILE]", summary: "Verify a bundle and print aggregate metrics without case details. No upload.", example: "share evidence --out metrics.json" },
  "clean-logs": { usage: "clean-logs RUN_ID [--apply DIGEST]", summary: "Preview removal of raw logs for one finished local run.", example: "clean-logs exp-…" },
  uninstall: {usage:"uninstall [--apply DIGEST]",summary:"Preview moving matching project skills and CLI to a local backup.",example:"uninstall"},
  install: {usage:"install [--preview] [--upgrade]",summary:"Install or update the local CLI and skills. Preview changes without writing.",example:"install --preview"},
  "verify-fix": {
    usage: "verify-fix DEV_BUNDLE --case ID [--require NAME]... [--validation FINAL_BUNDLE | --plan --config FILE | --run --config FILE --bundle DIR --max-attempts N [--max-tokens N] [--entry FILE] [--resume ID] [--jsonl]] [--out FILE | --draft DIR [--target FILE]]",
    summary: "Verify one repair, lost passes and costs separately from release.",
    example: "verify-fix dev --case reschedule --require authorized --validation fresh --out fix.md",
  },
  triage: {usage:"triage BASE_ID CANDIDATE_ID | BUNDLE [--require NAME]...",summary:"Group failures by case and find the first regression to investigate.",example:"triage evidence --require authorized"},
  start: {usage:"start "+connection+" [--max-attempts N] [--max-tokens N] [--jsonl]", summary:"Measure a new snapshot on dev. Add a candidate for a report and bundle.", example:'start --entry agent.mjs --candidate fix.mjs --hypothesis "Handle retries"'},
  cases: {usage:"cases [INPUT] [--out FILE]", summary:"Discover JSON or JSONL examples, or turn verified dev traces into a draft.",example:"cases evals.jsonl --out agent-lab.cases.json"},
  gate: {usage:"gate (--config FILE [--entry FILE] [--max-attempts N] [--max-tokens N] [--resume ID] | BASE_ID CANDIDATE_ID | BUNDLE) [--base FILE] [--candidate FILE] [--require NAME]... [--release] [--junit FILE]",summary:"Fail CI on any incorrect candidate, missing evidence or failed required check.",example:"gate evidence --require authorized --release --junit results.xml"},
  setup: { usage: "setup "+connection, summary: "Find a project or prepare a standalone agent. No login or execution.", example: "setup --skills" },
  iterate: { usage: "iterate [--config FILE] [--entry FILE] [--split NAME] [--continue-from VERSION] [--max-attempts N] [--max-tokens N] [--resume ID] [--pause-file FILE] [--out FILE] [--bundle DIR] [--jsonl]", summary: "Test a change against the current local baseline and save the decision.", example: "iterate --split dev --out review.html" },
  review: { usage: "review VERSION [--config FILE] [--require NAME]... [--target FILE] [--out DIR]", summary: "Show the developer's choices. Accept for local review with --out.", example: "review v2 --require authorized" },
  history: { usage: "history [--config FILE] [--entry FILE] [--out FILE]", summary: "Verify saved iterations, versions, failures and the current baseline.", example: "history --out history.html" },
  decide: { usage: "decide BASE_ID CANDIDATE_ID | BUNDLE", summary: "Assess a comparison offline against promotion rules. No history changes.", example: "decide evidence" },
  restore: { usage: "restore VERSION_OR_CANDIDATE_ID [--config FILE] --out FILE", summary: "Recover exact source bytes to a new file. Includes rejected candidates.", example: "restore v1 --out original.mjs" },
  select: { usage: "select VERSION [--config FILE] [--reason TEXT]", summary: "Move the local baseline to an accepted version without changing source.", example: "select v1" },
  abandon: { usage: "abandon BASE_ID [--config FILE] [--reason TEXT]", summary: "Close a stopped iteration, preserving its evidence. Does not stop a process.", example: "abandon exp-…" },
  guide: { usage: "guide [TOPIC]", summary: "Read a short offline guide or the complete manual.", example: "guide beta" },
  demo: { usage: "demo [--framework vercel-ai|openclaw [--bundle DIR]] [--out FILE]", summary: "Replay an AI SDK or OpenClaw experiment offline.", example: "demo --framework vercel-ai --out results.html --bundle study" },
  init: { usage: "init [--effects | --framework SDK] [DIR]", summary: "Start a process example or test SQLite writes with --effects.", example: "init warehouse" },
  doctor: { usage: "doctor [--config FILE] [--entry FILE] [--split NAME]", summary: "Inspect files, planned attempts and host permissions without executing code.", example: "doctor --config lab.json" },
  run: { usage: "run --variant base|candidate [--config FILE] [--entry FILE] [--split NAME] [--max-attempts N] [--max-tokens N] [--resume ID] [--pause-file FILE] [--jsonl]", summary: "Execute one arm on development tasks. For final use pair --split final.", example: "run --variant base" },
  checks: { usage: "checks BASE_ID CANDIDATE_ID | BUNDLE [--require NAME]...", summary: "Compare verifier checks and find identical replies with different effects.", example: "checks evidence --require journal --json" },
  diagnose: { usage: "diagnose ID", summary: "Find costly or failed trials, repeated context and unchanged results.", example: "diagnose exp-… --json" },
  inspect: { usage: "inspect ID [--case NAME]", summary: "Read a local run. Choose a case for answers, tool results and citations.", example: "inspect exp-… --case dispatch" },
  pair: { usage: "pair [--config FILE] [--entry FILE] [--split NAME] [--max-attempts N] [--max-tokens N] [--resume ID] [--pause-file FILE] [--jsonl]", summary: "Interleave both variants and decide. Defaults to lab.json and dev.", example: "pair --config lab.json --split dev" },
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
      "Review custom host code and settings before authorizing a run. See agent-lab guide trust.",
      "For the final split, set the top-level lock to the reviewed candidate SHA-256.",
      "Check with shasum -a 256 FILE. See agent-lab guide.",
    ] : [];
    if(command==="guide") policy.push("Topics • "+topics.join(", "));
    if (["setup","start","init"].includes(command)) policy.push(
      "SDK choices • langgraph, openai-agents, vercel-ai. For the calendar use init --framework openclaw.",
      "Use a fresh directory for init. It does not install packages or start a model."
    );
    if (["setup","start"].includes(command)) policy.push(
      "Use --framework standalone to skip SDK detection for an ESM module.",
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
    if (usage.includes("--max-attempts")) policy.push(
      "--max-attempts checks the whole plan before running, including both versions when paired.",
      "--max-tokens pauses between provider attempts. A running attempt or retry can cross it.",
      "Unknown usage stops a budgeted run. No hard billing limit is enforced.",
      command === "iterate" ? "Resume inherits the limit. Ask before increasing it." :
        "Repeat --max-tokens on a limited resume. Ask before raising it. Prior attempts count."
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
    if (command === "install") policy.push(
      "Run the trusted new executable in your project. --preview lists the changes.",
      "Use --upgrade to back up and replace changed CLI and skill files. Check local edits first."
    );
    if (command === "verify-fix") policy.push(
      "Use --out review.html for a standalone report or --out fix.md for Markdown.",
      "Compare a failing development baseline with a proposed repair. Require a fix on",
      "every repeat and no new failures. Trusted token and time increases are capped at 10%.",
      "Use --plan to estimate a new validation, then ask before spending more.",
      "Use --validation with a locked final bundle, or --run to collect fresh groups.",
      "Resume with the same case and required checks. Repeat any token limit as a total.",
      "After approval, --draft saves passing evidence and snapshots locally. Add",
      "--target for a patch against the exact baseline. Drafts cannot run experiments.",
      "Exit 0 for a targeted fix, 1 for failure, 2 for unknown or error. No promotion.",
    );
    if (command === "share") policy.push(
      "Print the metrics as JSON or write them to a new file with --out.",
      "Review before sharing. Even counts can reveal sensitive information about small groups.",
      "This summary cannot prove release readiness. Keep the original bundle private."
    );
    if (command === "clean-logs") policy.push(
      "Without --apply, preview only. Review the count and size, then supply the preview digest.",
      "This permanently removes recognized raw logs. Recorded attempts still contain private data.",
      "See agent-lab guide privacy for retained files and independent audit considerations."
    );
    if (command === "usage") policy.push(
      "Verify a comparison offline. Totals include incorrect attempts and retries.",
      "First and later calls appear only when each token count can be attributed.",
      "Use --json for every trial and input, output and cache token counts.",
      "Trial IDs may be sensitive. Use share for an aggregate-only summary.",
      "Exit 0 means analysis succeeded. Use gate to enforce a release policy."
    );
    if (command === "demo") policy.push(
      "No model, account or server required. The default is a small synthetic fixture.",
      "With --framework vercel-ai, inspect the cost of a CI tool in an AI SDK agent.",
      "With --framework openclaw, inspect the recorded calendar repair.",
      "Both verify development and validation comparisons. --bundle DIR exports them.",
      "Exit 0 means the replay succeeded. Use gate --release to check readiness.",
    );
    if (command === "triage") policy.push(
      "Offline diagnosis. Use --json for all cases, including individual trial results.",
      "Exit 0 for passing tests, 1 for failures, 2 for unknown results or errors."
    );
    if (command === "review") policy.push(
      "Preview the current promoted version offline. Ask the developer before acting.",
      "--out DIR records acceptance in history and writes REVIEW.md and both snapshots. Add --target FILE",
      "to write a Git patch instead of snapshots. FILE must match the tested parent.",
      "Exit 0 means the review succeeded. Use gate --release to check readiness.",
    );
    if (command === "iterate") policy.push(
      "After a promotion, ask the developer before spending more. For an approved",
      "new dev iteration add --continue-from VERSION. Omit it when resuming.",
    );
    if (["iterate", "decide"].includes(command)) policy.push(
      "For automatic local promotion use trusted final measurements, at least two groups",
      "and two trials, no lost matches, and at most +10% total tokens and elapsed time.",
      "Start with iterate on dev. Use --split final with that exact change for confirmation.",
      "Use iterate on fresh groups. Development, unmetered and fixture data cannot advance a version.",
      "Exit 0 promote, 1 reject, 2 hold or error. No deployment or source replacement."
    );
    return [summary, "Usage: agent-lab " + usage + " [--json]", "Example: agent-lab " + example, ...policy, ...legacy].join("\n");
  }
  const group = (label: string, names: string[]) => [
    "", label, ...names.map(name => "  " + name.padEnd(16) + commands[name].summary),
  ];
  return [
    "Agent Lab • Compare agent changes on the same tasks and verify real outcomes.",
    "",
    "  Inspect a tool change     agent-lab demo --framework vercel-ai --out results.html",
    "  Inspect OpenClaw          agent-lab demo --framework openclaw --out results.html",
    "  Fix duplicate writes      agent-lab guide repair-tutorial",
    "  Connect a coding agent    agent-lab install --preview",
    "  Review project access     agent-lab guide trust",
    "  Try your labeled cases    agent-lab start --entry agent.mjs",
    ...group("Get started", ["guide", "install", "uninstall", "doctor", "demo", "init", "cases", "setup", "start"]),
    ...group("Run an experiment", ["run", "pair", "iterate", "compare"]),
    ...group("Investigate a result", ["diagnose", "triage", "usage", "inspect", "checks", "verify-fix", "gate"]),
    ...group("Choose a version", ["decide", "history", "review", "restore", "select", "abandon"]),
    ...group("Review the evidence", ["report", "export", "verify-bundle", "share", "clean-logs"]),
    "",
    "Use COMMAND --help for examples, --json for one result, --jsonl for progress on stderr.",
    "Exit 0 success, 1 failed check or trade-off, 2 invalid or inconclusive.",
    ...(repo ? [
      "", "Repository commands • pnpm lab (experimental)",
      "  pnpm lab tickets • " + Object.keys(ticketHelp).join(", ") + " (compare uses UUIDs)",
      "  pnpm lab db • " + Object.values(investigationHelp).join(", "),
      "  Use init DIR for the process example. Bare pnpm lab init creates a database trial.",
    ] : []),
  ].join("\n");
}
