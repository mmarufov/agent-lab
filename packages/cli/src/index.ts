import { displayReasons, offlineEffects } from "../../runner/src/checks";
import { embedded } from "./assets";
import { correctness,qualityLine } from "../../runner/src/gate";
import { decide } from "../../runner/src/decision";
import { unscored } from "../../runner/src/diagnose";
import { attachmentCount } from "../../runner/src/trace";
import { existsSync, realpathSync, cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs, stripVTControlCharacters } from "node:util";
import { cliEnvelopeSchema, comparisonSchema, type Comparison, type Run } from "../../contracts/src/experiment";
import { commands, help } from "./help";
import { version } from "../package.json";
import files from "./files.json";
import effects from "./effects.json";
import topics from "./topics.json";

const options = {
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

// Keep terminal controls and directional overrides out of human output.
function plain(text: string) {
  return stripVTControlCharacters(text).replace(/[\p{Cc}\p{Cf}]/gu, c => c === "\n" ? c : " ");
}

function shellArg(value: string) {
  return /^[A-Za-z0-9._/-]+$/.test(value) ? value : "'" + value.replaceAll("'", `'"'"'`) + "'";
}

function measurement(run: Run) {
  return run.manifest.measurement === "fixture" ? "Fixture • synthetic usage" : run.manifest.measurement;
}

function reliabilitySummary(r: NonNullable<Comparison["reliability"]>) {
  const signed = (n: number) => (n > 0 ? "+" : "") + n.toFixed(2);
  const budget = (n: number | null) => n === null ? "unknown" :
    signed(n) + "% " + (n > 10 ? "(over limit)" : "(within limit)");
  return [
    "Verified gain " + (r.gain === null ? "unknown" : signed(r.gain) + "% relative") +
      "   Target +20% or more",
    "Verified rate change • exploratory 95% interval " +
      (r.interval ? r.interval.map(signed).join(" to ") + " percentage points" : "unavailable"),
    "Total tokens " + budget(r.tokenChange) + "   Elapsed time " + budget(r.timeChange) +
      "   Limit +10% each",
  ];
}

function assess(c:Comparison){
  if(c.verdict==="ship")return decide(c);
  if(c.verdict==="inconclusive" && c.base.manifest.measurement==="provider"){
    const policy=decide(c);
    // A relative gain can be undefined while a hard budget breach is known.
    if(policy.action==="reject")return policy;
  }
}
function summarize(c: Comparison, assessment = assess(c)) {
  const { base, candidate } = c.totals;
  // The immutable experiment verdict and the version decision answer
  // different questions. Name both when a developer reopens a bundle.
  const selection = assessment ?? (c.verdict === "inconclusive" ? decide(c) : undefined);
  const blocked = selection && selection.action !== "promote";
  const offline = offlineEffects(c);
  const value = (n: number | null) => n == null ? "unknown" : n.toFixed(1);
  return [
    (blocked ? "LOCAL BASELINE " + selection.action.toUpperCase() :
      selection?.action === "promote" ? "ELIGIBLE FOR LOCAL REVIEW" : c.verdict.toUpperCase()) + (c.reliability ? " • Reliability" : "") +
      " • " + c.base.manifest.split + " • " + measurement(c.base) + " • " + c.id,
    ...(selection && c.verdict === "inconclusive" ? ["Experiment inconclusive for automatic promotion."] : []),
    qualityLine(correctness(c)),
    ...displayReasons(c, blocked ? selection.reasons : c.reasons),
    ...(base.timeouts + candidate.timeouts ? [
      (base.timeouts + candidate.timeouts) + " timed out. Incomplete pairs are unscored."
    ] : []),
    (base.timeouts + candidate.timeouts ? "Recorded attempts" :
      "Verified " + base.verified + "/" + c.expected + " → " + candidate.verified + "/" + c.expected + "   Coverage") +
      " " + base.attempts + " → " + candidate.attempts + " of " + c.expected,
    ...(c.reliability && !offline ? reliabilitySummary(c.reliability) : []),
    !offline && "Total tokens " + (base.tokens ?? "unknown") + " → " + (candidate.tokens ?? "unknown") +
      "   Per verified " + value(base.perVerified) + " → " + value(candidate.perVerified) +
      "   Savings " + (c.savings === null ? "unknown" : value(c.savings) + "%"),
    "Correct " + base.correct + " → " + candidate.correct + ([c.base, c.candidate].some(run => run.attempts.some(attachmentCount)) ? "   Evidence checks " : "   Citations ") + base.citations + " → " + candidate.citations +
      "   Format " + base.format + " → " + candidate.format + "   Unsupported " + base.unsupported + " → " + candidate.unsupported,
    "Verified pairs " + c.wins + " wins / " + c.ties + " ties / " + c.losses + " losses" +
      (offline ? "" : (c.reliability ? "   Exploratory 95% savings interval " : "   Exploratory 95% interval ") +
      (c.interval ? c.interval.map(n=>value(n)+"%").join(" to ") : "unavailable")),
    "Model calls " + base.calls + " → " + candidate.calls + "   Tool calls " + base.tools + " → " + candidate.tools + "   Time " + base.elapsedMs + " → " + candidate.elapsedMs + " ms",
    c.losses && "Lost pairs: " + c.pairs.filter(p=>p.base?.verified && p.candidate && !p.candidate.verified &&
      p.candidate.status === "complete").map(p=>p.caseId+" #"+p.trial).join(", "),
    c.regressions.length && "Regressions: " + c.regressions.join(", "),
    c.improvements.length && "Improvements: " + c.improvements.join(", "),
  ].filter(Boolean).join("\n");
}

function describe(run: Run, focus?: string) {
  const m = run.manifest;
  const attempts = run.attempts.filter(a => !focus || a.caseId === focus);
  const expected = (focus ? 1 : m.cases.length) * m.trials;
  return [
    m.id + " • " + m.variant + " • " + m.split + " • " + measurement(run) +
      (m.objective ? " • " + m.objective : ""),
    attempts.filter(a => a.verified).length + "/" + expected + " verified • " + attempts.length + " recorded",
    ...attempts.flatMap(a => {
      const attached = a.tools.slice(0, attachmentCount(a));
      return [
        a.caseId + " #" + a.trial + "   " + (unscored(a) ? "unscored probe" : a.verified ? "verified" : a.status === "complete" ? "failed" : a.status) +
          (a.outcome && a.calls === 0 ? "   " : "   " + (a.usage?.totalTokens ?? "unknown") + " tokens   ") + a.calls + " calls   " + a.elapsedMs + " ms",
        a.error,
        a.outcome && "Host observation • " + a.outcome.changes.length +
          (a.outcome.changes.length === 1 ? " change • " : " changes • ") + (a.outcome.before !== a.outcome.after
            ? "final state changed" : "final state unchanged"),
        focus && a.callUsage && "Tokens by model call • " + a.callUsage.map(u => u.totalTokens).join(" + "),
        ...(focus && a.outcome ? a.outcome.changes.map((change, i) =>
          "Change " + (i + 1) + " " + JSON.stringify(change)) : []),
        a.retry && "Retried unchanged " + a.retry.target + " • " + a.retry.first.usage.totalTokens +
          " + " + a.retry.lastUsage.totalTokens + " tokens",
        focus && a.retry && "First result " + JSON.stringify(a.retry.first.answer),
        ...(focus ? [
          a.providerAnswer !== undefined && a.providerAnswer !== a.answer &&
            "Original model answer (before edits) " + JSON.stringify(a.providerAnswer),
          "Answer: " + JSON.stringify(a.answer),
          ...a.tools.map((t, i) => i < attached.length
            ? "Attachment " + t.id + " " + JSON.stringify(t.args) +
              "\nAttached file: " + JSON.stringify(t.result) + "\nSent: " + JSON.stringify(t.sent)
            : "Tool " + t.id + " " + t.name + (t.error ? " failed" : "") + " " + JSON.stringify(t.args) +
            "\nReturned: " + JSON.stringify(t.result) + "\nSent: " + (t.sent === null ? "unconfirmed" : JSON.stringify(t.sent))),
          ...a.grade?.checks.map(check => (check.pass ? "PASS " : unscored(a) && ["answer","labeled"].includes(check.name) ? "UNSCORED " : "FAIL ") + check.name + " • " + check.detail) ?? [],
          ...a.grade?.refs.map(ref =>
            (attached.some(t => t.id === ref.toolId) ? "Verifier-linked evidence • " : "") +
            "Line " + ref.line + " via " + ref.toolId + " • " + JSON.stringify(ref.quote)) ?? [],
        ] : []),
      ];
    }),
    attempts.some(unscored) && "Probe ran without an independent label. Add expected answers before measuring quality.",
    focus ? "Use --json for full source and event records." : "Next: agent-lab inspect " + m.id + " --case " + m.cases[0].id,
  ].filter(Boolean).join("\n");
}

function response(result: unknown, text: string, exitCode = 0) {
  return { result, text, exitCode };
}

async function execute(argv: string[], repo: boolean) {
  const [command, ...args] = argv;
  if (!command || ["help", "--help", "-h"].includes(command) || args.includes("--help") || args.includes("-h")) {
    const text = help(command === "help" ? args.find(a => !a.startsWith("-")) ?? "" :
      command && !command.startsWith("-") ? command : "", repo);
    return response({ help: text }, text);
  }
  if (["--version", "-v", "version"].includes(command)) return response({ version }, version);
  if (!Object.hasOwn(commands, command)) throw new Error("Unknown command. See agent-lab --help.");
  const usage = commands[command].usage;
  const { values, positionals: ids, tokens } = parseArgs({ args, options, allowPositionals: true, tokens: true });
  const seen = new Set<string>();
  for (const token of tokens) {
    if (token.kind !== "option") continue;
    if ((seen.has(token.name) && token.name !== "require") || (token.name !== "json" && !usage.match(/--[a-z-]+/g)?.includes("--" + token.name)) ||
        (token.value !== undefined && !token.value.trim())) throw new Error("Invalid option. Usage: " + usage);
    seen.add(token.name);
  }
  const fail = (): never => { throw new Error("Usage: agent-lab " + usage); };
  const count: Record<string, number[]> = { "verify-fix":[1], triage: [1, 2], guide:[0,1], review:[1], cases:[0,1], gate:[0,1,2], diagnose: [1], checks: [1, 2], decide: [1, 2], select: [1], abandon: [1], restore: [1], init: [0, 1], inspect: [1], compare: [2], export: [2], report: [1, 2], "verify-bundle": [1] };
  if (!(Object.hasOwn(count, command) ? count[command] : [0]).includes(ids.length)) fail();

  // A bundle and a history ledger have strict directory contents. A new
  // report inside either would silently invalidate evidence on the next read.
  for (const output of [values.out, values.junit, values.bundle, values.draft]) {
    if (!output || !existsSync(dirname(output))) continue;
    const parent = realpathSync.native(dirname(output));
    if (existsSync(join(parent, "comparison.json")) && existsSync(join(parent, "SHA256SUMS")))
      throw Error("Choose an output path outside the sealed evidence bundle.");
    const ledger = resolve(".agent-lab/history");
    if (parent === ledger || parent.startsWith(ledger + sep))
      throw Error("Choose an output path outside the version history.");
    if (/[/\\]\.agent-lab[/\\]exp-[0-9a-f-]{36}(?:[/\\]|$)/i.test(parent))
      throw Error("Choose an output path outside the recorded runs.");
  }

  if (command === "verify-fix") {
    const { run, plan, validation, config, draft, target, out } = values;
    if (!values.case || (target && !draft) || (draft && (out || run))) return fail();
    if (plan && (run || validation || draft || out || !config)) return fail();
    if (run) {
      if (!config || !values.bundle || !values["max-attempts"] || validation) return fail();
    } else if ((config && !plan) || values.bundle || values.entry || values.resume ||
        values["max-attempts"] || values["max-tokens"] || values.jsonl) return fail();
  }
  if(command==="gate"){
    if(ids.length ? values.config || values.entry : !values.config || values.release) return fail();
  }

  const assets = fileURLToPath(new URL(".", import.meta.url));
  if (command === "demo" && (values.framework || values.bundle)) {
    if (values.framework !== "openclaw") return fail();
    const { calendarDemo } = await import("./calendar-demo");
    return calendarDemo(assets, values.out, values.bundle);
  }
  if(command==="install"){
    const {install}=await import("./setup");
    return install(assets, repo, { preview: values.preview, upgrade: values.upgrade });
  }
  if(command==="cases"){
    const { generateCases }=await import("./cases");
    return generateCases({input:ids[0],out:values.out});
  }
  if (command === "setup" || command === "start") {
    const options={ assets, repo, name: values.name, model: values.model, entry: values.entry, skills: values.skills,
      candidate:values.candidate, hypothesis:values.hypothesis, framework:values.framework, objective:values.objective,port:values.port };
    if(command==="start"){
      const {start}=await import("./start");
      return start(options,event=>console.error(values.jsonl?JSON.stringify({version:1,...event}):plain(event.run+" • "+event.message)));
    }
    const { setup } = await import("./setup");
    return setup(options);
  }
  if (command === "guide") {
    if(ids.length && !topics.includes(ids[0])) throw Error("Choose a topic • "+topics.join(", "));
    const guide=(ids.length?ids:topics).map(page=>embedded?.[page+"-guide.md"] ??
      readFileSync(join(assets, "../../../docs/experiments/" + page + ".md"), "utf8")).join("\n");
    return response({ guide }, guide);
  }
  if (command === "init") {
    const dir = ids[0] ?? "lab-example";
    if(values.framework) {
      if(values.effects) return fail();
      const {starter}=await import("./starters");
      return starter(dir,values.framework,assets);
    }
    mkdirSync(dir);
    const example = values.effects ? "effects" : "process";
    const source = join(assets, repo ? "../../../examples" : ".", example);
    for (const file of values.effects ? effects : files) {
      if (embedded) writeFileSync(join(dir, file), embedded[example + "/" + file], { flag: "wx" });
      else cpSync(join(source, file), join(dir, file), { force: false, errorOnExist: true });
    }
    writeFileSync(join(dir, ".gitignore"), "/.agent-lab/\n", { flag: "wx" });
    if (values.effects) return response({dir, example},
      "Created " + dir + ". In that directory run agent-lab iterate --out review.html\n" +
      "Expect rejection. Both replies match, but SQLite records duplicate writes. No model or delivery service is used. Fix it with agent-lab guide repair-tutorial.");
    return response({ dir }, "Created " + dir + ". In that directory run agent-lab doctor --config lab.json then agent-lab pair.");
  }
  const node = process.versions.node;
  if (command === "doctor" && !node.startsWith("24.")) throw new Error("Use Node 24. Found " + node + ".");
  if (command === "doctor" && !values.config && !values.split && !values.entry) {
    return response({ node }, "Node " + node + " • offline CLI ready. Check execution with agent-lab doctor --config lab.json.");
  }
  const runner = await import("../../runner/src/index");
  const auto = ".agent-lab/setup/lab.json";
  const config = values.config ?? (!existsSync("lab.json") && existsSync(auto) ? auto : "lab.json");
  const configured = relative(process.cwd(), resolve(config));
  const named = /^\.agent-lab\/setups\/([a-zA-Z0-9][a-zA-Z0-9_-]{0,79})\/lab\.json$/.exec(configured);
  const linked = named || configured === auto;
  if (values.entry && !linked) throw Error("--entry checks projects created by setup. Use their original --config path.");
  if (linked && (["doctor", "run", "pair", "iterate"].includes(command) || (command === "gate" && !ids.length) || (command === "verify-fix" && values.run))) {
    const { checkOrigin } = await import("./setup");
    const state = checkOrigin(process.cwd(), values.entry?.replace(/^\.\//, ""), named?.[1]);
    if (values.entry && !state) throw Error("Missing setup receipt. Cannot verify the supplied --entry.");
    if(command==="gate" && state?.candidate && !values.candidate)
      throw Error("This setup copied a candidate file. Include --candidate FILE to match the current source to the tested snapshot.");
    if (state?.source === "unchecked" && !values.resume)
      throw Error("Custom entry. Include --entry FILE with the original project-relative path so drift can be checked.");
    if (state?.stale && !values.resume)
      throw Error(state.warning + " For a fresh snapshot, run agent-lab setup --name NAME --entry " + shellArg(state.entry!));
    if ((command === "pair" || command === "iterate") && state && !values.resume &&
        JSON.parse(readFileSync(config, "utf8")).hypothesis === "Describe the candidate change before comparing.") {
      const message = "The history will use a placeholder. Describe the change in hypothesis in " + config + " before your next comparison.";
      console.error(values.jsonl ? JSON.stringify({version:1,message}) : plain(message));
    }
    if (state?.warning && !(command==="gate" && values.candidate && !state.stale)) console.error(values.jsonl ? JSON.stringify({version: 1, message: state.warning}) : plain(state.warning));
  }
  if (command === "verify-fix") {
    const { verifyFixCommand } = await import("./verify-fix");
    return verifyFixCommand(ids[0], {
      config, target: values.case!, require: values.require, validation: values.validation,
      run: values.run, bundle: values.bundle, limit: values["max-attempts"], budget: values["max-tokens"],
      plan: values.plan, draft: values.draft, file: values.target,
      resume: values.resume, out: values.out,
      onProgress: event => console.error(values.jsonl ? JSON.stringify({version:1,...event}) : plain(event.run+" • "+event.message)),
    });
  }
  const historyArg = values.config ? " --config " + shellArg(config) : "";
  if (command === "review") {
    const { review } = await import("./review");
    const required = values.require ?? [];
    const requireArg = required.map(n => " --require " + shellArg(n)).join("");
    return review(config, ids[0], { historyArg, requireArg, required, out: values.out, target: values.target });
  }
  if (["iterate", "decide", "history", "select", "abandon", "restore"].includes(command)) {
    const { iterations } = await import("./iteration");
    return iterations(command, ids, {
      config, bundle:values.bundle, bundleArg: command === "decide" && ids.length === 1 ? shellArg(ids[0]) : undefined, reason: values.reason, split: values.split, resume: values.resume, limit: values["max-attempts"], budget: values["max-tokens"], out: values.out,
      pauseFile: values["pause-file"], configArg: historyArg + (values.entry ? " --entry " + shellArg(values.entry) : ""),
      historyArg, continueFrom: values["continue-from"],
      onProgress: event => console.error(values.jsonl ? JSON.stringify({ version: 1, ...event }) : plain(event.run + " • " + event.message)),
    });
  }
  const resume = (id: string) => "Resume missing work: agent-lab " + command +
    (command === "run" ? " --variant " + values.variant : "") + " --config " + shellArg(config) +
    (values.entry ? " --entry " + shellArg(values.entry) : "") + " --split " + shellArg(values.split ?? "dev") + " --resume " + id +
    (values["pause-file"] ? " --pause-file " + shellArg(values["pause-file"]) : "");
  if (command === "doctor") {
    const details = await runner.doctor(config, values.split);
    return response({ ...details, node }, "Preflight passed (guest not run) • Node " + node + " • " + details.cases + " cases • " + details.identity +
      (details.changed ? "\nNext: agent-lab pair --config " : "\nCandidate matches the baseline. Measure it before editing.\nNext: agent-lab run --variant base --config ") +
      shellArg(config) + (values.entry ? " --entry " + shellArg(values.entry) : "") + " --split " + shellArg(details.split));
  }
  if (command === "diagnose") {
    const { diagnose } = await import("../../runner/src/diagnose");
    return diagnose(runner.inspect(ids[0]));
  }
  if (command === "inspect") {
    const run = runner.inspect(ids[0]);
    if (values.case && !run.manifest.cases.some(c => c.id === values.case)) throw new Error("Unknown case. Omit --case to list the run.");
    const result = values.case ? {
      manifest: run.manifest, attempts: run.attempts.filter(a => a.caseId === values.case), focus: values.case,
    } : run;
    return response(result, describe(run, values.case));
  }
  if (command === "run" || command === "pair" || command === "compare") {
    let c: Comparison;
    if (command === "compare") c = runner.compare(ids[0], ids[1]);
    else {
      const variant = command === "pair" ? "both" : values.variant;
      if (variant !== "both" && variant !== "base" && variant !== "candidate") return fail();
      if (command === "run" && variant === "both") return fail();
      const result = await runner.run({
        config, split: values.split ?? "dev", variant, resume: values.resume, pauseFile: values["pause-file"],
        onProgress: event => console.error(values.jsonl ? JSON.stringify({ version: 1, ...event }) : plain(event.run + " • " + event.message)),
      });
      if (!result.comparison) {
        const run = result.runs[0];
        const incomplete = run.attempts.length !== run.manifest.cases.length * run.manifest.trials ||
          run.attempts.some(a => a.status === "error" || a.status === "interrupted" ||
            a.status === "timeout");
        const missing = run.attempts.length < run.manifest.cases.length * run.manifest.trials;
        return response(run, describe(run) + (missing ? "\n" + resume(run.manifest.id) : ""),
          incomplete || run.attempts.some(unscored) ? 2 : run.attempts.every(a => a.verified) ? 0 : 1);
      }
      c = result.comparison;
    }
    comparisonSchema.parse(c);
    const next = command === "pair" && (c.base.attempts.length < c.expected || c.candidate.attempts.length < c.expected)
      ? resume(c.base.manifest.id)
      : "Next: agent-lab report " + c.base.manifest.id + " " + c.candidate.manifest.id + " --out report.html";
    const selection = assess(c);
    const exit = selection ? (selection.action === "promote" ? 0 : selection.action === "reject" ? 1 : 2)
      : c.verdict === "illustrative" ? 0 : c.verdict === "inconclusive" ? 2 : 1;
    return response(c, summarize(c, selection) + "\n" + next, exit);
  }
  if (command==="gate") {
    const {gateCommand}=await import("./gate");
    return gateCommand(ids,{...values,config,onProgress:event=>console.error(plain(event.run+" • "+event.message))});
  }

  const recorded = command === "demo";
  const out = values.out;
  if ((command === "export" || command === "report") && !out) return fail();
  const c = recorded ? (embedded
    ? runner.verifyRecords(embedded["demo/comparison.json"], embedded["demo/SHA256SUMS"])
    : runner.verifyBundle(join(assets, repo ? "../demo" : "demo"))) :
    ids.length === 1 ? runner.verifyBundle(ids[0]) : runner.compare(ids[0], ids[1]);
  comparisonSchema.parse(c);
  if (command === "triage") {
    const { triage } = await import("./triage");
    return triage(c, values.require, ids.length === 1 ? shellArg(ids[0]) : undefined);
  }
  if (command === "checks") {
    const { checkSummary, describeChecks, requireChecks } = await import("../../runner/src/checks");
    const summary = checkSummary(c);
    if (values.require) {
      const gate = requireChecks(summary, values.require);
      const lines = gate.required.map(r => r.status.toUpperCase() + " • " + JSON.stringify(r.name) +
        " • " + r.passed + "/" + summary.expected + " candidate passes • " + r.missing + " unmatched");
      return response({ ...summary, required: gate.required }, [...lines, describeChecks(summary)].join("\n"), gate.exitCode);
    }
    return response(summary, describeChecks(summary));
  }
  if (command === "export" && out) {
    runner.exportBundle(c, out);
    return response({ id: c.id, out }, "Exported " + c.id + ". Review before sharing.\nNext: agent-lab verify-bundle " + shellArg(out));
  }
  if (out) {
    const { renderReport } = await import("../../report/src/index");
    writeFileSync(out, renderReport(c, recorded), { flag: "wx", mode: 0o600 });
  }
  const next = out ? "Open " + out + " in your browser." : recorded ? "Next: agent-lab demo --out demo.html" :
    "Next: agent-lab report " + shellArg(ids[0]) + " --out report.html";
  return response({ recorded, out, comparison: c, selection:decide(c).action, quality:correctness(c) },
    (recorded ? "RECORDED DEMO • no execution\n" : command === "verify-bundle" ? "Bundle verified • recorded evidence matches the comparison\n" : "") + summarize(c) + "\n" + next);
}

export async function cli(argv: string[], repo = false) {
  const json = argv.includes("--json");
  const command = argv[0] ?? "help";
  try {
    const { result, text, exitCode } = await execute(argv, repo);
    console.log(json ? JSON.stringify(cliEnvelopeSchema.parse({ version: 1, command, exitCode, result })) : plain(text));
    process.exitCode = exitCode;
  } catch (error) {
    const message = error instanceof SyntaxError ? "Invalid JSON. Check the input files and records." :
      plain(error instanceof Error ? error.message : "Command failed.");
    const hint = command === "doctor" ? "Check the config path and runtime. See agent-lab doctor --help." :
      "See agent-lab " + (Object.hasOwn(commands, command) ? command + " " : "") + "--help.";
    if (json) console.log(JSON.stringify(cliEnvelopeSchema.parse({ version: 1, command, exitCode: 2, error: { message, hint } })));
    else console.error(message + "\n" + hint);
    process.exitCode = 2;
  }
}
