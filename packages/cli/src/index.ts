import { displayReasons, offlineEffects } from "../../runner/src/checks";
import { ZodError } from "zod";
import { boundedFile } from "../../runner/src/inputs";
import { hostScope, withHostPolicy } from "../../runner/src/host";
import { classifyHost } from "./trust";
import { argumentsFor, wantsJson } from "./arguments";
import { checkDestinations } from "./destinations";
import { embedded, invocation, positional, option } from "./assets";
import { correctness,qualityLine } from "../../runner/src/gate";
import { currentAssessment, scoredCounts, scoredPair } from "../../runner/src/compare";
import { assessRuns, decide } from "../../runner/src/decision";
import { unscored } from "../../runner/src/diagnose";
import { attachmentCount } from "../../runner/src/trace";
import { existsSync, cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { stripVTControlCharacters } from "node:util";
import { cliEnvelopeSchema, comparisonSchema, type Comparison, type Run } from "../../contracts/src/experiment";
import { commands, help } from "./help";
import { version } from "../package.json";
import files from "./files.json";
import effects from "./effects.json";
import topics from "./topics.json";
import { PrivacyError, share, warnPrivateOutput } from "./privacy";

// Keep terminal controls and directional overrides out of human output.
function plain(text: string) {
  return stripVTControlCharacters(text).replace(/[\p{Cc}\p{Cf}]/gu, c => c === "\n" ? c : " ");
}

function limit(name: string, value?: string) {
  if (value === undefined) return;
  if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value)))
    throw Error("--" + name + " must be a positive integer.");
  return Number(value);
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

function assess(c:Comparison, decision?: ReturnType<typeof decide>){
  if(c.verdict==="ship")return decision ?? decide(c);
  if(c.verdict==="inconclusive" && c.base.manifest.measurement==="provider"){
    const policy=decision ?? decide(c);
    // A relative gain can be undefined while a hard budget breach is known.
    if(policy.action==="reject")return policy;
  }
}
function summarize(record: Comparison, decision?: ReturnType<typeof decide>, c = currentAssessment(record)) {
  const counts = scoredCounts(c);
  const assessment = assess(c, decision);
  const { base, candidate } = c.totals;
  // The immutable experiment verdict and the version decision answer
  // different questions. Name both when a developer reopens a bundle.
  const selection = assessment ?? (c.verdict === "inconclusive" ? decision ?? decide(c) : undefined);
  const blocked = selection && selection.action !== "promote";
  const offline = offlineEffects(c);
  const value = (n: number | null) => n == null ? "unknown" : n.toFixed(1);
  return [
    (blocked ? "LOCAL BASELINE " + selection.action.toUpperCase() :
      selection?.action === "promote" ? "ELIGIBLE FOR LOCAL REVIEW" : c.verdict.toUpperCase()) + (c.reliability ? " • Reliability" : "") +
      " • " + c.base.manifest.split + " • " + measurement(c.base) + " • " + c.id,
    ...(selection && c.verdict === "inconclusive" ? ["Experiment inconclusive for automatic promotion."] : []),
    !record.policy && "Original verdict (policy 1) • " + record.verdict + ". Current assessment uses policy 2.",
    qualityLine(correctness(c)),
    ...displayReasons(c, blocked ? selection.reasons : c.reasons),
    ...(base.timeouts + candidate.timeouts ? [
      (base.timeouts + candidate.timeouts) + " timed out. Incomplete pairs are unscored."
    ] : []),
    (counts.scored < c.expected ? "Recorded attempts" :
      "Verified " + base.verified + "/" + c.expected + " → " + candidate.verified + "/" + c.expected + "   Coverage") +
      " " + base.attempts + " → " + candidate.attempts + " of " + c.expected,
    !counts.scored && "No scored pairs",
    ...(counts.scored === c.expected && c.reliability && !offline ? reliabilitySummary(c.reliability) : []),
    !offline && "Total tokens " + (base.tokens ?? "unknown") + " → " + (candidate.tokens ?? "unknown") +
      "   Per verified " + value(base.perVerified) + " → " + value(candidate.perVerified) +
      "   Savings " + (c.savings === null ? "unknown" : value(c.savings) + "%"),
    counts.scored === c.expected && "Correct " + base.correct + " → " + candidate.correct + ([c.base, c.candidate].some(run => run.attempts.some(attachmentCount)) ? "   Evidence checks " : "   Citations ") + base.citations + " → " + candidate.citations +
      "   Format " + base.format + " → " + candidate.format + "   Unsupported " + base.unsupported + " → " + candidate.unsupported,
    counts.scored > 0 && "Verified pairs " + counts.wins + " wins / " + counts.ties + " ties / " + counts.losses + " losses" +
      (offline ? "" : (c.reliability ? "   Exploratory 95% savings interval " : "   Exploratory 95% interval ") +
      (c.interval ? c.interval.map(n=>value(n)+"%").join(" to ") : "unavailable")),
    "Model calls " + base.calls + " → " + candidate.calls + "   Tool calls " + base.tools + " → " + candidate.tools + "   Time " + base.elapsedMs + " → " + candidate.elapsedMs + " ms",
    counts.losses && "Lost pairs: " + c.pairs.filter(p=>scoredPair(p.base,p.candidate) && p.base?.verified && p.candidate && !p.candidate.verified &&
      p.candidate.status === "complete").map(p=>p.caseId+" #"+p.trial).join(", "),
    c.regressions.length && "Regressions: " + c.regressions.join(", "),
    c.improvements.length && "Improvements: " + c.improvements.join(", "),
  ].filter(Boolean).join("\n");
}

function describe(run: Run, focus?: string) {
  const m = run.manifest;
  const attempts = run.attempts.filter(a => !focus || a.caseId === focus);
  const suggested = attempts.find(a => a.status !== "complete") ??
    attempts.find(a => !a.verified) ?? attempts[0];
  const expected = (focus ? 1 : m.cases.length) * m.trials;
  return [
    m.id + " • " + m.variant + " • " + m.split + " • " + measurement(run) +
      (m.objective ? " • " + m.objective : ""),
    (attempts.some(unscored) ? "Unscored probe • " : attempts.filter(a => a.verified).length + "/" + expected + " verified • ") + attempts.length + " recorded",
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
    focus ? "Use --json for full source and event records." :
      suggested && "Next: " + invocation + " inspect " + m.id + " --case " + suggested.caseId,
  ].filter(Boolean).join("\n");
}

function response(result: unknown, text: string, exitCode = 0) {
  return { result, text, exitCode };
}

async function execute(argv: string[], repo: boolean) {
  const { command, ids, values, usage, topic, showVersion } = argumentsFor(argv);
  if (topic !== undefined) {
    const text = help(topic, repo);
    return response({ help: text }, text);
  }
  if (showVersion) return response({ version }, version);
  const fail = (): never => { throw new Error("Usage: agent-lab " + usage); };
  checkDestinations(command, ids, values);

  if (command === "share") return share(ids[0], values.out);
  if (command === "clean-logs") {
    const { cleanLogs } = await import("./clean-logs");
    return cleanLogs(ids[0], values.apply);
  }
  warnPrivateOutput(command, values);

  if (command === "verify-fix") {
    const { run, plan, validation, config, draft, target, out } = values;
    if (!values.case || (target && !draft) || (draft && (out || run))) return fail();
    if (plan && (run || validation || draft || out || !config)) return fail();
    if (run) {
      if (!config || !values.bundle || !values["max-attempts"] || validation) return fail();
    } else if ((config && !plan) || values.bundle || values.entry || values.resume ||
        values["max-attempts"] || values["max-tokens"] || values.jsonl) return fail();
  }
  if (command === "gate") {
    if (ids.length ? values.config || values.entry || values.resume ||
        values["max-attempts"] || values["max-tokens"] : !values.config || values.release) return fail();
  }
  const limits = {
    maxAttempts: limit("max-attempts", values["max-attempts"]),
    maxTokens: limit("max-tokens", values["max-tokens"]),
  };

  const assets = fileURLToPath(new URL(".", import.meta.url));
  if (command === "demo" && (values.framework || values.bundle)) {
    if (values.framework === "vercel-ai") {
      const { sdkDemo } = await import("./sdk-demo");
      return sdkDemo(assets, values.out, values.bundle);
    }
    if (values.framework !== "openclaw") return fail();
    const { calendarDemo } = await import("./calendar-demo");
    return calendarDemo(assets, values.out, values.bundle);
  }
  if (command === "uninstall") {
    const { uninstall } = await import("./setup");
    return uninstall(values.apply);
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
    const scope = hostScope.getStore();
    if (scope && command === "start" && values.model) scope.localModel = true;
    const options={ assets, repo, name: values.name, model: values.model, entry: values.entry, skills: values.skills,
      candidate:values.candidate, hypothesis:values.hypothesis, framework:values.framework, objective:values.objective,port:values.port };
    if(command==="start"){
      const {start}=await import("./start");
      return start({ ...options, ...limits },event=>console.error(values.jsonl?JSON.stringify({version:1,...event}):plain(event.run+" • "+event.message)));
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
  if (command === "doctor" && !values.config && !values.split && !values.entry) {
    return response({ node }, "Node " + node + " • offline CLI ready. Inspect a configuration with " + invocation + " doctor --config lab.json.");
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
      throw Error(state.warning + " For a fresh snapshot, run " + invocation + " setup --name NAME" + option("entry", state.entry!));
    if ((command === "pair" || command === "iterate") && state && !values.resume &&
        JSON.parse(boundedFile(config).toString("utf8")).hypothesis === "Describe the candidate change before comparing.") {
      const message = "The history will use a placeholder. Describe the change in hypothesis in " + config + " before your next comparison.";
      console.error(values.jsonl ? JSON.stringify({version:1,message}) : plain(message));
    }
    if (state?.warning && !(command==="gate" && values.candidate && !state.stale)) console.error(values.jsonl ? JSON.stringify({version: 1, message: state.warning}) : plain(state.warning));
  }
  if (command === "verify-fix") {
    const { verifyFixCommand } = await import("./verify-fix");
    return verifyFixCommand(ids[0], {
      config, target: values.case!, require: values.require, validation: values.validation,
      run: values.run, bundle: values.bundle, ...limits,
      plan: values.plan, draft: values.draft, file: values.target,
      resume: values.resume, out: values.out,
      onProgress: event => console.error(values.jsonl ? JSON.stringify({version:1,...event}) : plain(event.run+" • "+event.message)),
    });
  }
  const historyArg = values.config ? option("config", config) : "";
  if (command === "review") {
    const { review } = await import("./review");
    const required = values.require ?? [];
    const requireArg = required.map(n => option("require", n)).join("");
    return review(config, ids[0], { historyArg, requireArg, required, out: values.out, target: values.target });
  }
  if (["iterate", "decide", "history", "select", "abandon", "restore"].includes(command)) {
    const { iterations } = await import("./iteration");
    return iterations(command, ids, {
      config, entry: values.entry, bundle:values.bundle, bundleArg: command === "decide" && ids.length === 1 ? positional(ids[0]) : undefined, reason: values.reason, split: values.split, resume: values.resume, ...limits, out: values.out,
      pauseFile: values["pause-file"], configArg: historyArg + (values.entry ? option("entry", values.entry) : ""),
      historyArg, continueFrom: values["continue-from"],
      onProgress: event => console.error(values.jsonl ? JSON.stringify({ version: 1, ...event }) : plain(event.run + " • " + event.message)),
    });
  }
  if (command === "doctor") {
    const details = await runner.doctor(config, values.split);
    const host = details.host;
    const preview = [
      "Static check • Node " + node + " • " + details.split + " • " + details.measurement,
      details.cases + " cases × " + details.trials + " trials • " + details.attemptsPerArm +
        " attempts per version • " + details.pairedAttempts + " attempts across both versions",
      "Attempt timeout " + details.timeoutMs + " ms • Local records under .agent-lab/",
      "No adapter, verifier, guest or model ran. Runtime availability is checked on execution.",
      host.kind === "offline" ? "Host • bundled offline code" : "Host • " + host.kind + " • " + host.destination,
      ...host.files.map(f => "  " + JSON.stringify(f.path) + "  " + f.sha256),
      ...(!host.authorized ? [
        "Review the source, configuration, dependencies and spending permissions before running.",
        "Approval digest • " + host.digest,
        "Supply AGENT_LAB_TRUST_DIGEST only for a reviewed command. See agent-lab guide trust.",
      ] : []),
    ].join("\n");
    return response({ ...details, node }, preview +
      (details.changed ? "" : "\nCandidate matches the baseline. Measure it before editing.") +
      "\nNext: " + invocation + (details.changed ? " pair" : " run --variant base") +
      option("config", config) + (values.entry ? option("entry", values.entry) : "") + option("split", details.split));
  }
  if (command === "diagnose") {
    const { diagnose } = await import("../../runner/src/diagnose");
    return diagnose(runner.inspect(ids[0]), invocation);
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
    let budget: Awaited<ReturnType<typeof runner.run>>["budget"] = null;
    const resume = (id: string) => {
      if (budget?.spent === null)
        return "Usage unknown. Inspect the failed attempt before doing any more work.";
      return (budget?.reached ? "Get approval for a total above " + budget.spent + " tokens.\n" : "") +
        "Resume missing work: " + invocation + " " + command +
        (command === "run" ? " --variant " + values.variant : "") + option("config", config) +
        (values.entry ? option("entry", values.entry) : "") + option("split", values.split ?? "dev") + " --resume " + id +
        (values["pause-file"] ? option("pause-file", values["pause-file"]) : "") +
        (limits.maxAttempts ? " --max-attempts " + limits.maxAttempts : "") +
        (budget ? " --max-tokens " + (budget.reached ? "APPROVED_TOTAL" : budget.maxTokens) : "");
    };
    if (command === "compare") c = runner.compare(ids[0], ids[1]);
    else {
      const variant = command === "pair" ? "both" : values.variant;
      if (variant !== "both" && variant !== "base" && variant !== "candidate") return fail();
      if (command === "run" && variant === "both") return fail();
      const result = await runner.run({
        config, ...limits, split: values.split ?? "dev", variant, resume: values.resume, pauseFile: values["pause-file"],
        onProgress: event => console.error(values.jsonl ? JSON.stringify({ version: 1, ...event }) : plain(event.run + " • " + event.message)),
      });
      budget = result.budget;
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
      : "Next: " + invocation + " report " + c.base.manifest.id + " " + c.candidate.manifest.id + " --out report.html";
    const selection = assess(c);
    const exit = selection ? (selection.action === "promote" ? 0 : selection.action === "reject" ? 1 : 2)
      : c.verdict === "illustrative" ? 0 : c.verdict === "inconclusive" ? 2 : 1;
    return response(c, summarize(c, selection) + "\n" + next, exit);
  }
  if (command==="gate") {
    const {gateCommand}=await import("./gate");
    return gateCommand(ids,{...values,...limits,config,onProgress:event=>console.error(plain(event.run+" • "+event.message))});
  }

  const recorded = command === "demo";
  const out = values.out;
  if ((command === "export" || command === "report") && !out) return fail();
  const c = recorded ? (embedded
    ? runner.verifyRecords(embedded["demo/comparison.json"], embedded["demo/SHA256SUMS"])
    : runner.verifyBundle(join(assets, repo ? "../demo" : "demo"))) :
    ids.length === 1 ? runner.verifyBundle(ids[0]) : runner.compare(ids[0], ids[1]);
  if (command === "usage") {
    const { usageCommand } = await import("./usage");
    return usageCommand(c, ids.length === 1 ? ids[0] : undefined);
  }
  if (command === "triage") {
    const { triage } = await import("./triage");
    return triage(c, values.require, ids.length === 1 ? positional(ids[0]) : undefined);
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
    return response({ id: c.id, out }, "Exported " + c.id + ". Review before sharing.\nNext: " + invocation + " verify-bundle " + positional(out));
  }
  // verifyBundle and compare already checked the original runs and bytes.
  // Keep those bytes available for export, with one current-policy view.
  let view;
  if (out) {
    const { writeReport } = await import("../../report/src/index");
    view = await writeReport(out, c, recorded);
  } else if (!c.policy) {
    view = assessRuns(c.base, c.candidate);
  }
  const current = view?.current ?? c;
  const next = out ? "Open " + out + " in your browser." : recorded ? "Next: " + invocation + " demo --out demo.html" :
    "Next: " + invocation + " report " + positional(ids[0]) + " --out report.html";
  const decision = view?.policy ?? decide(current);
  return response({ recorded, out, comparison: c, policy: decision.evidence.policy, selection: decision.action, quality: correctness(current) },
    (recorded ? "RECORDED DEMO • no execution\n" : command === "verify-bundle" ? "Bundle verified • recorded evidence matches the comparison\n" : "") + summarize(c, decision, current) + "\n" + next);
}

export async function cli(argv: string[], repo = false) {
  const json = wantsJson(argv);
  const command = argv[0] ?? "help";
  try {
    if (!process.versions.node.startsWith("24.")) throw Error("Use Node 24. Found " + process.versions.node + ".");
    const { result, text, exitCode } = await withHostPolicy(
      classifyHost, false,
      () => execute(argv, repo),
    );
    console.log(json ? JSON.stringify(cliEnvelopeSchema.parse({ version: 1, command, exitCode, result })) : plain(text));
    process.exitCode = exitCode;
  } catch (error) {
    const message = (command === "share" || command === "clean-logs") && !(error instanceof PrivacyError)
      ? "Check arguments and choose an output outside protected evidence."
      : error instanceof ZodError
      ? "Invalid input or evidence. Review the schema in agent-lab guide cli. First issue: " +
        (error.issues[0]?.code ?? "invalid format") + "."
      : error instanceof SyntaxError ? "Invalid JSON. Check the input files and records." :
      plain(error instanceof Error ? error.message : "Command failed.");
    const hint = command === "doctor" ? "Check the config path and runtime. See agent-lab doctor --help." :
      "See agent-lab " + (Object.hasOwn(commands, command) ? command + " " : "") + "--help.";
    if (json) console.log(JSON.stringify(cliEnvelopeSchema.parse({ version: 1, command, exitCode: 2, error: { message, hint } })));
    else console.error(message + "\n" + hint);
    process.exitCode = 2;
  }
}
