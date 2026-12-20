import { isUtf8 } from "node:buffer";
import { hostname } from "node:os";
import { runVerifier } from "./verifier";
import { randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
  chmodSync,
  renameSync,
} from "node:fs";
import { dirname, join, resolve, basename } from "node:path";
import { pathToFileURL } from "node:url";
import {
  attemptSchema,
  configSchema,
  gradeSchema,
  manifestSchema,
  runSchema,
  type Config,
  type Manifest,
  type Attempt,
  type Run,
} from "../../contracts/src/experiment";
import { execute, sandboxIdentity, type Guest } from "./sandbox";
import {
  hash,
  identity,
  processTrace,
  seal,
  traceSchema,
  validateRun,
  verified,
  verifyProviderEvidence,
  verifyTrace,
  type Trace,
} from "./trace";
import { compareRuns } from "./compare";

function read(file: string) {
  const bytes = readFileSync(file);
  if (!isUtf8(bytes) || bytes.includes(0))
    throw Error("Expected UTF-8 text: " + basename(file));
  return bytes.toString("utf8");
}
const json = (file: string) => JSON.parse(read(file));
const write = (file: string, value: unknown) =>
  writeFileSync(file, JSON.stringify(value) + "\n", {
    mode: 0o600,
    flag: "wx",
  });
const directory = (path: string) =>
  mkdirSync(path, { mode: 0o700, recursive: true });
function location(id: string) {
  if (!/^exp-[0-9a-f-]{36}$/.test(id))
    throw Error("Invalid experiment ID. Use an exp- ID from run or pair.");
  return resolve(".agent-lab", id);
}
interface Adapter {
  doctor(root: string, settings: unknown, base: string): Promise<string>;
  preload?(options: {
    settings: unknown;
    signal: AbortSignal;
    timeoutMs: number;
  }): Promise<void>;
  invoke(input: {
    root: string;
    settings: unknown;
    source: string;
    task: string;
    code: string;
    variant: string;
    trial: number;
    signal: AbortSignal;
    timeoutMs: number;
    seed: number;
    home: string;
    cwd: string;
    raw: string;
    execute: (g: Guest) => Promise<string>;
  }): Promise<Trace>;
}
function separateGroups(config: Config) {
  const seen = new Set(config.cases.filter(c => c.split !== "final").map(c => c.group.toLowerCase()));
  if (config.cases.some(c => c.split === "final" && seen.has(c.group.toLowerCase())))
    throw Error("Final groups must be separate from other splits in the configuration.");
}

export function checkWorkload(config: Config, expected?: Manifest) {
  if (config.cases.length > 1000 || config.cases.length * config.trials > 10000)
    throw Error(
      "Limit each experiment to 1,000 cases and 10,000 attempts per arm.",
    );
  const groups = new Set(config.cases.map(c => c.group));
  if (new Set([...groups].map(group => group.toLowerCase())).size !== groups.size)
    throw Error("Use one consistent spelling for each group. Groups differing only in case are not separate.");
  if (expected) separateGroups(config);
  if (expected && (
    config.task !== expected.task || config.objective !== expected.objective ||
    config.measurement !== expected.measurement || config.timeoutMs !== expected.timeoutMs ||
    config.seed !== expected.seed ||
    !expected.runtime.includes(" settings=" + hash(config.settings ?? {}) + " ")
  ))
    throw Error("Validation requires the same task, objective, measurement and settings.");
}

async function prepare(
  file: string,
  split?: string,
  options?: Options,
) {
  const baseline = options?.baseline;
  const developmentLock = options?.selected;
  const root = dirname(resolve(file));
  const config = configSchema.parse(json(file));
  if (developmentLock) {
    if (config.lock && config.lock !== developmentLock)
      throw Error("Configured lock conflicts with the development selection.");
    config.lock = developmentLock;
  }
  const path = (name: string) => resolve(root, name);
  const { task, trials, timeoutMs, seed, measurement } = config;
  checkWorkload(config, options?.validationParent);
  const seenIds = new Set<string>(),
    seenSources = new Set<string>();
  for (const c of config.cases) {
    const digest = hash(read(path(c.source)));
    if (seenIds.has(c.id.toLowerCase()) || seenSources.has(digest))
      throw Error("Duplicate case ID or source across the workload.");
    seenIds.add(c.id.toLowerCase());
    seenSources.add(digest);
  }
  split ??= config.cases.some((c) => c.split === "dev")
    ? "dev"
    : config.cases[0].split;
  const selected = config.cases.filter((c) => c.split === split);
  if (!selected.length) throw Error("No cases for this split.");
  const count = (options?.variant === "both" ? 2 : 1) * selected.length * trials;
  if (
    options?.maxAttempts !== undefined &&
    (!Number.isSafeInteger(options.maxAttempts) || count > options.maxAttempts)
  )
    throw Error(
      "Plan requires " +
        count +
        " attempts. Increase --max-attempts or select a smaller split.",
    );
  const labels = new Map<string, string>();
  const cases = selected.map((c) => {
    const source = read(path(c.source)),
      label = read(path(c.labels));
    JSON.parse(label);
    labels.set(c.id, label);
    if (
      !source.trim() ||
      source
        .trimEnd()
        .split("\n")
        .some(
          (l, i) => !l.startsWith("L" + String(i + 1).padStart(4, "0") + " "),
        )
    )
      throw Error(
        "Expected numbered UTF-8 lines beginning L0001 in " + c.source,
      );
    return {
      id: c.id,
      group: c.group,
      source,
      sourceHash: hash(source),
      labelsHash: hash(label),
    };
  });
  const configured = read(path(config.base));
  if (
    baseline &&
    ![baseline.original, hash(baseline.code)].includes(hash(configured))
  )
    throw Error(
      "The configured baseline changed outside this history. Restore the original or current version, or start a separate config.",
    );
  const base = baseline?.code ?? configured,
    candidate = read(path(config.candidate));
  if (!config.adapter && (!base.trim() || !candidate.trim()))
    throw Error("Process entry files must not be empty.");
  const verifier = read(path(config.verifier));
  if (split === "final" && !config.lock)
    throw Error(
      'Missing top-level "lock". Before releasing final tasks, record the reviewed candidate SHA-256 with shasum -a 256 FILE. See agent-lab guide.',
    );
  if (split === "final" && config.lock !== hash(candidate))
    throw Error(
      'Candidate bytes differ from "lock". Restore the reviewed file and verify with shasum -a 256 FILE. Keep the original lock.',
    );
  if (measurement === "provider" && !config.adapter)
    throw Error("Provider evidence requires a trusted recorder adapter.");
  const adapter = config.adapter
    ? hash(read(path(config.adapter)))
    : hash("process-v1");
  // Reject drift before importing an unexpected host adapter. Runtime
  // identity is checked separately once the approved doctor has run.
  const expected = options?.validationParent;
  if (expected && (adapter !== expected.adapter || hash(base) !== expected.sourceHash ||
      hash(verifier) !== expected.verifier))
    throw Error("Validation requires the same baseline, adapter, verifier, task and settings.");
  const plugin: Adapter | undefined = config.adapter
    ? await import(pathToFileURL(path(config.adapter)).href + "?v=" + adapter)
    : undefined;
  const sandbox = sandboxIdentity();
  const runtime = [
    "runner/1",
    sandbox,
    "settings=" + hash(config.settings ?? {}),
    plugin ? await plugin.doctor(root, config.settings, base) : "process-v1",
  ].join(" ");
  const common = {
    version: 1 as const,
    split,
    task,
    trials,
    timeoutMs,
    seed,
    measurement,
    ...(config.objective && { objective: config.objective }),
    runtime,
    adapter,
    verifier: hash(verifier),
    base: hash(base),
    cases,
  };
  function manifest(
    id: string,
    variant: "base" | "candidate",
    series?: Manifest["series"],
  ) {
    const sourceHash = variant === "base" ? common.base : hash(candidate);
    if (variant === "candidate" && sourceHash === common.base)
      throw Error("Candidate is unchanged. Edit " + config.candidate);
    if (variant === "candidate" && config.lock && config.lock !== sourceHash)
      throw Error(
        "Set lock to the selected candidate SHA-256 before a final run.",
      );
    const file = basename(config.candidate);
    const lines = (s: string) => (s ? s.replace(/\n$/, "").split("\n") : []);
    const patch = (s: string, prefix: string) => [
      ...lines(s).map((l) => prefix + l),
      ...(s && !s.endsWith("\n") ? ["\\ No newline at end of file"] : []),
    ];
    const old = lines(base),
      updated = lines(candidate);
    const diff =
      [
        "--- a/" + basename(config.base),
        "+++ b/" + file,
        `@@ -${old.length ? 1 : 0},${old.length} +1,${updated.length} @@`,
        ...patch(base, "-"),
        ...patch(candidate, "+"),
      ].join("\n") + "\n";
    const proposal =
      variant === "base"
        ? null
        : {
            parent: common.base,
            hash: sourceHash,
            path: file,
            diff,
            hypothesis: config.hypothesis,
          };
    const value = {
      ...common,
      id,
      variant,
      sourceHash,
      proposal,
      ...(series && { series }),
      identity: "",
    };
    value.identity = identity(value);
    const parsed = manifestSchema.parse(value);
    validateRun({ manifest: parsed, attempts: [] });
    return parsed;
  }
  return {
    root,
    config,
    common,
    manifest,
    base,
    candidate,
    labels,
    verifier,
    plugin,
    sandbox,
  };
}
export async function doctor(config: string, split?: string) {
  const p = await prepare(config, split);
  const changed = p.base !== p.candidate;
  if (changed || p.common.split === "final" || p.config.lock)
    p.manifest("doctor", "candidate");
  return {
    ok: true as const,
    changed,
    split: p.common.split,
    identity: p.manifest("doctor", "base").identity,
    cases: p.common.cases.length,
    runtime: p.common.runtime,
  };
}
export function inspect(id: string): Run {
  const path = location(id);
  const manifest = manifestSchema.parse(json(join(path, "manifest.json")));
  if (manifest.id !== id) throw Error("Manifest ID mismatch.");
  const attempts = readdirSync(join(path, "attempts"))
    .sort()
    .filter((name) => name.endsWith(".json"))
    .map((name) => {
      const a = attemptSchema.parse(json(join(path, "attempts", name)));
      if (name !== a.caseId + "-" + a.trial + ".json")
        throw Error("Attempt file and trial identity disagree.");
      return a;
    });
  const value = runSchema.parse({ manifest, attempts });
  validateRun(value);
  return value;
}
export function compare(baseId: string, candidateId: string) {
  return compareRuns(inspect(baseId), inspect(candidateId));
}
type Prepared = Awaited<ReturnType<typeof prepare>>;
async function attempt(
  p: Prepared,
  m: Manifest,
  c: Manifest["cases"][number],
  trial: number,
  signal: AbortSignal,
  id: string,
) {
  const parent = location(m.id);
  const raw = join(parent, "private", id);
  directory(raw);
  const temp = mkdtempSync(join(parent, "guest-")),
    cwd = join(temp, "job"),
    home = join(temp, "home");
  directory(cwd);
  directory(home);
  const startedAt = new Date().toISOString(),
    start = performance.now();
  let trace: Trace = {
    tools: [],
    usage: null,
    calls: 0,
    answer: "",
    events: [],
  };
  let grade = null,
    status: Attempt["status"] = "complete",
    error = null,
    elapsedMs: number | undefined;
  try {
    const code = p[m.variant],
      source = c.source,
      task = m.task;
    const launch = (g: Guest) =>
      execute(g, m.timeoutMs, signal, raw, p.sandbox);
    if (p.plugin) {
      const captured = traceSchema.parse(
        await p.plugin.invoke({
          root: p.root,
          settings: p.config.settings,
          source,
          task,
          code,
          variant: m.variant,
          trial,
          signal,
          timeoutMs: m.timeoutMs,
          seed: m.seed,
          home,
          cwd,
          raw,
          execute: launch,
        }),
      );
      // Reject incompatible adapter claims before assigning them. A failed
      // collection must remain readable in history even when grading fails.
      verifyProviderEvidence(captured, m);
      trace = captured;
    } else {
      const entry = join(cwd, "guest.mjs");
      writeFileSync(entry, code);
      chmodSync(entry, 0o644);
      trace = processTrace(
        await launch({
          cwd,
          home,
          entry,
          stdin: JSON.stringify({ source, task }),
        }),
      );
    }
    elapsedMs = Math.round(performance.now() - start);
    const checker = join(raw, "verifier.mjs");
    writeFileSync(checker, p.verifier, { mode: 0o600 });
    const input = JSON.stringify({
      source,
      labels: JSON.parse(p.labels.get(c.id)!),
      answer: trace.answer,
      tools: trace.tools,
      ...(trace.outcome && { outcome: trace.outcome, events: trace.events }),
    });
    const result = await runVerifier(checker, input, signal);
    const checked = gradeSchema.parse(JSON.parse(result));
    verifyTrace(trace, checked, source, m);
    grade = checked;
  } catch (e) {
    // A verifier failure after settlement must not inflate agent latency.
    const grading = elapsedMs !== undefined;
    elapsedMs ??= Math.round(performance.now() - start);
    const message = e instanceof Error ? e.message : "Unknown collection error";
    writeFileSync(
      join(raw, "error.txt"),
      (grading ? "Verification failed. " : "") + message,
      { mode: 0o600 },
    );
    status = signal.aborted
      ? "interrupted"
      : message === "timeout"
        ? "timeout"
        : "error";
    const diagnostic =
      message.startsWith("Guest failed") &&
      existsSync(join(raw, "stderr")) &&
      readFileSync(join(raw, "stderr")).length
        ? "stderr"
        : "error.txt";
    error =
      status === "error"
        ? (grading
            ? "Verification failed. Inspect .agent-lab/"
            : "Collection failed. Inspect .agent-lab/") +
          m.id +
          "/private/" +
          id +
          "/" +
          diagnostic
        : status;
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
  // Canonical schema field order also makes the serialized evidence digest portable.
  const normalized = attemptSchema.omit({ evidence: true }).parse({
    id,
    caseId: c.id,
    trial,
    status,
    error,
    elapsedMs,
    startedAt,
    ...trace,
    grade,
    verified: verified(grade),
  });
  return seal(normalized, m);
}
// An interrupted process may have committed a complete record just before
// rename. Never resample a started attempt, even after SIGKILL or a reboot.
function recover(
  file: string,
  manifest: Manifest,
  caseId: string,
  trial: number,
) {
  const { pid, host, time, id } = json(file + ".started");
  if (host !== hash(hostname()) || !Number.isSafeInteger(pid) || pid < 1)
    throw Error(
      "Cannot establish ownership of the unfinished trial. Resume on the original machine.",
    );
  try {
    process.kill(pid, 0);
    throw Error(
      "Trial already active in process " + pid + ". Inspect " + manifest.id,
    );
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ESRCH") throw e;
  }
  if (existsSync(file + ".tmp")) {
    const a = attemptSchema.parse(json(file + ".tmp"));
    if (a.id !== id || a.caseId !== caseId || a.trial !== trial)
      throw Error("Invalid recovery record.");
    validateRun({ manifest, attempts: [a] });
    renameSync(file + ".tmp", file);
    return;
  }
  const partial = seal(
    {
      id,
      caseId,
      trial,
      status: "interrupted",
      error: "Collector stopped before saving. Timing and usage unknown.",
      elapsedMs: 0,
      startedAt: time,
      answer: "",
      tools: [],
      usage: null,
      calls: 0,
      grade: null,
      verified: false,
      events: [],
    },
    manifest,
  );
  write(file, attemptSchema.parse(partial));
}

export interface Options {
  validationParent?: Manifest;
  validationKey?: string;
  /** A local version selected by the iteration ledger. Never overwrite project files. */
  baseline?: { code: string; original: string };
  selected?: string;
  maxAttempts?: number;
  maxTokens?: number;
  onPlan?: (base: Manifest, config: Config) => void;
  onReady?: (manifests: Manifest[]) => void;
  config: string;
  split: string;
  variant: "both" | "base" | "candidate";
  resume?: string;
  pauseFile?: string;
  onProgress?: (event: { run: string; message: string }) => void;
}
export async function run(o: Options) {
  if (o.split === "final" && o.variant !== "both")
    throw Error(
      "Use pair --split final with a locked candidate for held-out evaluation.",
    );
  const p = await prepare(o.config, o.split, o);
  if (
    o.maxTokens !== undefined &&
    (!Number.isSafeInteger(o.maxTokens) ||
      o.maxTokens < 1 ||
      p.config.measurement !== "provider")
  )
    throw Error(
      "--max-tokens requires positive limits and a trusted provider recorder.",
    );
  const store = resolve(".agent-lab");
  directory(store);
  if (!existsSync(join(store, ".gitignore")))
    writeFileSync(join(store, ".gitignore"), "*\n", { flag: "wx" });
  const variants =
    o.variant === "both" ? (["base", "candidate"] as const) : [o.variant];
  const ids: string[] = o.resume
    ? json(join(location(o.resume), "series.json"))
    : variants.map(() => "exp-" + randomUUID());
  if (
    new Set(ids).size !== ids.length ||
    ids.length !== variants.length ||
    (o.resume && !ids.includes(o.resume))
  )
    throw Error("Resume with the original command and split.");
  const series =
    ids.length === 2
      ? { base: ids[0], candidate: ids[1], lock: hash(p.candidate) }
      : undefined;
  const manifests = variants.map((v, i) => p.manifest(ids[i], v, series));
  o.onPlan?.(manifests[0], p.config);
  // Pin the repair question as well as the workload. A plain pair resume
  // must not bypass the validation command or drop its spending limit.
  const receipt = join(location(ids[0]), "validation.json");
  const budget = join(location(ids[0]), "validation-budget.json");
  if (o.resume && (o.validationKey || existsSync(receipt))) {
    if (!o.validationKey || !existsSync(receipt) || json(receipt).key !== o.validationKey)
      throw Error("Resume with verify-fix and the original development bundle, case and required checks.");
    if (!o.maxTokens && existsSync(budget))
      throw Error("Resume with an explicit --max-tokens total. Earlier attempts count toward the limit.");
  }
  for (const m of manifests) {
    const path = location(m.id);
    const ownership = join(path, "iteration.json");
    if (o.resume) {
      if (!o.onReady && existsSync(ownership))
        throw Error(
          "This run belongs to version history. Resume through agent-lab iterate.",
        );
      if (
        JSON.stringify(json(join(path, "series.json"))) !==
          JSON.stringify(ids) ||
        JSON.stringify(inspect(m.id).manifest) !== JSON.stringify(m)
      )
        throw Error("Resume refused. Frozen inputs or runtime changed.");
    } else {
      directory(join(path, "attempts"));
      if (o.onReady) write(ownership, { version: 1 });
      write(join(path, "manifest.json"), m);
      write(join(path, "series.json"), ids);
    }
  }
  if (o.validationKey) {
    if (!o.resume) write(receipt, {version:1, key:o.validationKey});
    if (o.maxTokens && !existsSync(budget)) write(budget, {version:1, initial:o.maxTokens});
  }
  // Publish the pair receipt only once both manifests are durable, before any attempt.
  o.onReady?.(manifests);
  for (const m of manifests)
    o.onProgress?.({ run: m.id, message: m.variant + " " + m.split });
  // A budget is a stop between attempts. A call or retry can cross it.
  // Count the attempts skipped on resume, including any previous failures.
  let spent = 0;
  function charge(a: Attempt) {
    if (o.maxTokens) spent += a.usage?.totalTokens || Infinity;
  }
  let preloadMs: number | null = null;
  const controller = new AbortController(),
    abort = () => controller.abort();
  process.once("SIGINT", abort);
  process.once("SIGTERM", abort);
  try {
    outer: for (let trial = 1; trial <= p.common.trials; trial++) {
      for (const [i, c] of p.common.cases.entries()) {
        const order =
          (i + trial + p.common.seed) % 2
            ? [...manifests].reverse()
            : manifests;
        for (const m of order) {
          if (controller.signal.aborted) break outer;
          const file = join(
            location(m.id),
            "attempts",
            c.id + "-" + trial + ".json",
          );
          if (existsSync(file)) {
            if (o.maxTokens) charge(attemptSchema.parse(json(file)));
            continue;
          }
          const marker = file + ".started";
          if (existsSync(marker)) {
            recover(file, m, c.id, trial);
            if (o.maxTokens) charge(attemptSchema.parse(json(file)));
            o.onProgress?.({
              run: m.id,
              message: c.id + " #" + trial + " recovered without repeating",
            });
            continue;
          }
          // A pause request is honored only between slots. Do not create a
          // start marker or count a never-launched attempt as interrupted.
          if (o.maxTokens && spent >= o.maxTokens) {
            o.onProgress?.({
              run: m.id,
              message: Number.isFinite(spent)
                ? "Paused at token budget after " + spent + " tokens"
                : "Paused because usage is unknown",
            });
            break outer;
          }
          if (o.pauseFile && existsSync(o.pauseFile)) {
            o.onProgress?.({
              run: m.id,
              message: "Paused before next attempt",
            });
            break outer;
          }
          // Never charge a shared cold start to whichever arm happened to
          // run first. Preload only when work remains. No task or label data.
          if (p.plugin?.preload && preloadMs === null) {
            const start = performance.now();
            try {
              await p.plugin.preload({
                settings: p.config.settings,
                signal: controller.signal,
                timeoutMs: m.timeoutMs,
              });
            } catch (err) {
              throw Error(
                "Model preload failed. " +
                  (err instanceof Error ? err.message : "") +
                  " Retry with --resume " +
                  ids[0] +
                  " after correcting the runtime.",
              );
            }
            preloadMs = Math.round(performance.now() - start);
            write(join(location(ids[0]), "preload-" + randomUUID() + ".json"), {
              at: new Date().toISOString(),
              elapsedMs: preloadMs,
            });
            o.onProgress?.({
              run: ids[0],
              message:
                "Shared model preload " +
                preloadMs +
                " ms, excluded from attempt timing",
            });
            if (controller.signal.aborted) break outer;
          }
          const id = randomUUID();
          write(marker, {
            id,
            pid: process.pid,
            host: hash(hostname()),
            time: new Date().toISOString(),
          });
          o.onProgress?.({ run: m.id, message: c.id + " #" + trial });
          const a = await attempt(p, m, c, trial, controller.signal, id);
          charge(a);
          write(file + ".tmp", a);
          renameSync(file + ".tmp", file);
          o.onProgress?.({
            run: m.id,
            message: c.id + " #" + trial + " " + a.status,
          });
        }
      }
    }
  } finally {
    process.off("SIGINT", abort);
    process.off("SIGTERM", abort);
  }
  const runs = ids.map(inspect);
  return {
    runs,
    preloadMs,
    comparison: runs.length === 2 ? compareRuns(runs[0], runs[1]) : undefined,
  };
}
