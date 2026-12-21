import { sourceRows } from "./inputs";
import { createHash } from "node:crypto";
import { z } from "zod";
import {
  toolSchema,
  attemptSchema,
  type Attempt,
  type Manifest,
  type Grade,
  type Run,
} from "../../contracts/src/experiment";

export function hash(value: unknown) {
  return createHash("sha256")
    .update(typeof value === "string" ? value : JSON.stringify(value))
    .digest("hex");
}

export const traceSchema = attemptSchema.pick({
  tools: true,
  answer: true,
  providerAnswer: true,
  retry: true,
  callUsage: true,
  outcome: true,
  usage: true,
  calls: true,
  events: true,
});
export type Trace = z.infer<typeof traceSchema>;
const finalSchema = traceSchema
  .pick({ answer: true, usage: true, calls: true })
  .extend({ type: z.literal("final") });
const returnedSchema = toolSchema
  .omit({ sent: true })
  .extend({ type: z.literal("tool") });

export function processTrace(stdout: string): Trace {
  const rows = stdout
    .trimEnd()
    .split("\n")
    .map((line) => JSON.parse(line));
  const { answer, calls, usage } = finalSchema.parse(rows.pop());
  const tools = rows.map((row) => {
    const { id, name, args, result, error } = returnedSchema.parse(row);
    return { id, name, args, result, error, sent: null };
  });
  return {
    tools,
    answer,
    calls,
    usage,
    events: [...tools.map((t) => "tool " + t.id), "settled"],
  };
}

// An ordinary tool can also be named "attachment". Only the initial
// context events designate files supplied before the first model call.
export function attachmentCount({ events, tools }: Pick<Trace, "events" | "tools">) {
  let count = 0;
  while (
    tools[count]?.name === "attachment" &&
    events[count] === "context " + tools[count].id
  ) count++;
  return count;
}

const linePrefix = (n: number) => "L" + String(n).padStart(4, "0") + " ";

function mappedLines(file: Trace["tools"][number], source: string[]) {
  const map = file.args.sourceLines;
  const rows = sourceRows(file.result);
  if (file.sent !== file.result || !Array.isArray(map) || map.length !== rows.length)
    throw Error("Invalid attachment or source line map.");

  const anchored = new Set<number>();
  let previous = 0;
  for (const [i, n] of map.entries()) {
    if (n === null) continue; // An inserted notice cannot support a reference.
    if (
      !Number.isSafeInteger(n) ||
      n <= previous ||
      source[n - 1] !== linePrefix(n) + rows[i]
    )
      throw Error("Invalid attachment source row.");
    anchored.add(n);
    previous = n;
  }
  if (!anchored.size) throw Error("No mapped attachment rows.");
  return anchored;
}

export function verified(grade: Grade | null) {
  return Boolean(grade?.correct && grade.citations && !grade.unsupported);
}

// Check before charging a live run, and again when replaying sealed evidence.
// Older provider traces contain only totals. Provider traces with outcomes need
// a breakdown, so every turn can be reconciled even on incorrect attempts.
type EvidenceMode = boolean | Pick<Manifest, "adapter" | "measurement">;
function usesProvider(mode: EvidenceMode) {
  return typeof mode === "boolean" ? mode : mode.measurement === "provider";
}

export function verifyProviderEvidence(trace: Trace, mode: EvidenceMode) {
  const provider = usesProvider(mode);
  const { providerAnswer, retry, outcome, callUsage, calls, usage } = trace;
  // Only a reviewed host adapter may observe side effects without a model.
  // Never infer zero usage from absent token receipts on a model run.
  const offline = typeof mode !== "boolean" && mode.measurement === "instrumented" &&
    mode.adapter !== hash("process-v1") && calls === 0 && usage === null;
  if (!provider && (providerAnswer !== undefined || retry || callUsage || (outcome && !offline)))
    throw Error("Provider evidence requires a trusted recorder.");
  if (outcome) {
    if (provider && !callUsage)
      throw Error("Host outcomes require usage for every provider call.");
    if (outcome.before !== outcome.after && !outcome.changes.length)
      throw Error("Host state changed with no recorded changes.");
  }
  if (retry && callUsage)
    throw Error("A file retry already supplies its own per-call usage.");
  // Grading can fail after both sessions were billed. Reconcile retries here
  // as well as ordinary turns so replay of an ungraded trace checks the cost.
  const turns = callUsage ?? (retry && [retry.first.usage, retry.lastUsage]);
  if (!turns) return;
  if (
    !usage ||
    turns.length !== calls ||
    turns.some((u) => !u.totalTokens) ||
    (Object.keys(usage) as (keyof typeof usage)[]).some(
      (key) => usage[key] !== turns.reduce((sum, turn) => sum + turn[key], 0),
    )
  )
    throw Error(retry ? "Retry requires two fully billed provider calls." :
      "Per-call usage does not reconcile with the attempt totals.");
}

export function verifyTrace(
  trace: Trace,
  grade: Grade,
  source: string,
  mode: EvidenceMode,
) {
  const provider = usesProvider(mode);
  verifyProviderEvidence(trace, mode);
  if (trace.retry) {
    const { first, lastUsage, target } = trace.retry;
    if (trace.providerAnswer === undefined) throw Error("Missing final retry provider answer.");
    const last = { ...trace, retry: undefined, usage: lastUsage, calls: 1 };
    for (const session of [first, last]) {
      const files = session.tools.filter(t => t.args.file === target);
      if (session.events.at(-2) !== "assistant stop")
        throw Error("Both retry sessions must finish normally.");
      if (
        attachmentCount(session) !== session.tools.length ||
        session.tools.some(t => t.sent !== t.result) ||
        files.length !== 1 || files[0].result !== first.answer
      ) throw Error("Retry requires a confirmed unchanged file in both sessions.");
    }
    if (
      first.tools.length !== last.tools.length ||
      first.tools.some((t, i) => t.id !== last.tools[i].id || t.args.file !== last.tools[i].args.file) ||
      !first.tools.some((t, i) => t.result !== last.tools[i].result)
    ) throw Error("Retry requires changed context on matching files.");
    // Only the last session can support a grade. Still check the first
    // session's ordering, attachment maps and provider completeness.
    verifyTrace(first, { ...grade, citations: false, refs: [] }, source, true);
    verifyTrace(last, grade, source, true);
    return;
  }
  const { tools, events } = trace;
  const attached = provider ? attachmentCount(trace) : 0;
  if (
    events.slice(attached).some((e) => e.startsWith("context ")) ||
    tools.slice(0, attached).some((t) =>
      t.error || typeof t.args.file !== "string" || !t.args.file.trim() ||
      !t.result.trim() || !t.sent?.trim()
    )
  )
    throw Error("Invalid or out-of-order context attachment.");
  if (
    events.filter((e) => e === "settled").length !== 1 ||
    events.at(-1) !== "settled" ||
    new Set(tools.map((t) => t.id)).size !== tools.length ||
    JSON.stringify(events.filter((e) => e.startsWith("tool "))) !==
      JSON.stringify(tools.slice(attached).map((t) => "tool " + t.id))
  )
    throw Error("Incomplete or duplicate tool trace.");
  if (provider && (trace.calls === 0 || tools.some((t) => t.sent === null)))
    throw Error("Missing provider evidence.");
  if (provider) {
    let calls = 0,
      results = 0;
    for (const event of events.slice(attached, -1)) {
      if (
        ["assistant toolUse", "assistant stop", "assistant length"].includes(
          event,
        )
      ) {
        if (calls && !results)
          throw Error("Assistant used a tool with no result.");
        calls++;
        results = 0;
        if (event !== "assistant toolUse" && calls !== trace.calls)
          throw Error("Premature final response.");
      } else if (event.startsWith("tool ") && calls) results++;
      else throw Error("Unknown or out-of-order provider event.");
    }
    // A provider-confirmed terminal token limit can still be billed.
    // Never let a partial completion pass as a verified answer.
    const limited = events.at(-2) === "assistant length";
    if (limited && verified(grade))
      throw Error("Token-limited responses cannot be verified.");
    if (
      calls !== trace.calls ||
      (!limited && events.at(-2) !== "assistant stop")
    )
      throw Error("Incomplete provider stream.");
  }
  if (grade.citations && !grade.refs.length)
    throw Error("No source references.");
  const lines = sourceRows(source);
  const maps = new Map<string, Set<number>>();
  for (const file of tools.slice(0, attached)) {
    if (Object.hasOwn(file.args, "sourceLines"))
      maps.set(file.id, mappedLines(file, lines));
  }
  for (const ref of grade.refs) {
    const tool = tools.find((t) => t.id === ref.toolId);
    const line = lines[ref.line - 1];
    const prefix = linePrefix(ref.line);
    const mapped = maps.get(ref.toolId);
    const exposed = (text: string | null) =>
      text !== null && sourceRows(text)
        .some(
          (row) =>
            row === line ||
            (tool?.name === "grep" &&
              row.endsWith(line) &&
              new RegExp("^[^\\s:]+([:-])" + ref.line + "\\1 $").test(
                row.slice(0, -line.length),
              )),
        );
    if (
      !line?.startsWith(prefix) ||
      !line.slice(prefix.length).includes(ref.quote) ||
      !tool ||
      tool.error ||
      (mapped
        ? !mapped.has(ref.line)
        : !exposed(tool.result) || (provider && !exposed(tool.sent)))
    )
      throw Error("Unsubstantiated citation at " + prefix);
  }
}
export function identity(m: Manifest) {
  const {
    version,
    split,
    task,
    trials,
    timeoutMs,
    seed,
    measurement,
    objective,
    runtime,
    verifier,
    adapter,
    base,
    cases,
  } = m;
  return hash({
    version,
    split,
    task,
    trials,
    timeoutMs,
    seed,
    measurement,
    objective,
    runtime,
    verifier,
    adapter,
    base,
    cases,
  });
}

export function seal(
  a: Omit<Attempt, "evidence">,
  manifest: Manifest,
): Attempt {
  return { ...a, evidence: hash([hash(manifest), a]) };
}
// The proposal deliberately includes a full-file hunk so both sources can be
// reconstructed without a checkout, even when a final newline is missing.
export function proposalSources(p: NonNullable<Manifest["proposal"]>) {
  const [from, to, hunk, ...rows] = p.diff.replace(/\n$/, "").split("\n");
  let i = 0;
  const side = (prefix: string) => {
    const chunks: string[] = [];
    while (rows[i]?.startsWith(prefix)) chunks.push(rows[i++].slice(1));
    const missing = rows[i] === "\\ No newline at end of file";
    if (missing) i++;
    const source = chunks.join("\n") + (chunks.length && !missing ? "\n" : "");
    return { source, digest: hash(source), count: chunks.length };
  };
  const before = side("-"),
    after = side("+");
  if (
    !from.startsWith("--- a/") ||
    to !== "+++ b/" + p.path ||
    hunk !==
      `@@ -${before.count ? 1 : 0},${before.count} +1,${after.count} @@` ||
    i !== rows.length ||
    before.digest !== p.parent ||
    after.digest !== p.hash
  )
    throw Error("Proposal diff and source digests disagree.");
  return { base: before.source, candidate: after.source };
}

export function validateRun({ manifest: m, attempts }: Run) {
  if (
    m.cases.length > 1000 ||
    m.cases.length * m.trials > 10000 ||
    identity(m) !== m.identity ||
    m.cases.some((c) => hash(c.source) !== c.sourceHash) ||
    new Set(m.cases.map((c) => c.id)).size !== m.cases.length ||
    new Set(m.cases.map((c) => c.sourceHash)).size !== m.cases.length
  )
    throw Error("Invalid or duplicate manifest evidence.");
  if (
    m.variant === "base"
      ? m.sourceHash !== m.base || m.proposal !== null
      : m.proposal?.hash !== m.sourceHash ||
        m.proposal.parent !== m.base ||
        m.sourceHash === m.base
  )
    throw Error("Invalid candidate lineage.");
  if (m.proposal) proposalSources(m.proposal);
  if (
    m.series &&
    (m.series[m.variant] !== m.id ||
      m.series.base === m.series.candidate ||
      (m.variant === "candidate" && m.series.lock !== m.sourceHash))
  )
    throw Error("Invalid pair identity or locked candidate.");
  const digest = hash(m);
  const seen = new Set<string>();
  for (const { evidence, ...a } of attempts) {
    const key = a.caseId + "/" + a.trial;
    const c = m.cases.find((c) => c.id === a.caseId);
    if (
      hash([digest, a]) !== evidence ||
      !c ||
      a.trial > m.trials ||
      seen.has(key) ||
      seen.has(a.id)
    )
      throw Error("Corrupt or duplicate attempt " + key);
    seen.add(key);
    seen.add(a.id);
    if (
      a.verified !== verified(a.grade) ||
      (a.status === "complete") !== Boolean(a.grade) ||
      (a.status === "complete") !== (a.error === null)
    )
      throw Error("Inconsistent grade.");
    if (a.grade)
      verifyTrace(a, a.grade, c.source, m);
    else verifyProviderEvidence(a, m);
  }
}
