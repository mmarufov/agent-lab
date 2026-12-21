import { boundedFile, sourceRows, workloadReader } from "./inputs";
import { hostPlan, hostScope } from "./host";
import { loadHost } from "./host-process";
import { isUtf8 } from "node:buffer";
import { hostname } from "node:os";
import { runVerifier } from "./verifier";
import { checkGroups, checkLimits, type RunLimits } from "./limits";
import { claimDirectory, ensureStore, localDirectory, withStudyLock } from "./writer";
import { requireUnseen } from "./freshness";
import { randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  lstatSync,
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
import { compareRuns, IncomparablePairError } from "./compare";

function read(file: string) {
  const bytes = boundedFile(file, 128 * 1024 * 1024);
  if (!isUtf8(bytes) || bytes.includes(0))
    throw Error("Expected UTF-8 text: " + basename(file));
  return bytes.toString("utf8");
}
const json = (file: string) => JSON.parse(read(file));
const write = (file: string, value: unknown) =>
  writeFileSync(file, JSON.stringify(value) + "\n", {
    // Flush the start marker before an external action and its result before
    // publication. Recovery must never repeat an ambiguous side effect.
    flush: true,
    mode: 0o600,
    flag: "wx",
  });
const directory = (path: string) =>
  mkdirSync(path, { mode: 0o700, recursive: true });
function location(id: string) {
  if (!/^exp-[0-9a-f-]{36}$/.test(id))
    throw Error("Invalid experiment ID. Use an exp- ID from run or pair.");
  const root = resolve(".agent-lab");
  const path = join(root, id);
  if (localDirectory(root) && localDirectory(path)) {
    localDirectory(join(path, "attempts"));
    localDirectory(join(path, "private"));
  }
  return path;
}
export interface Adapter {
  stopped?: () => boolean;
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
    execute: (g: Guest, shutdown?: AbortSignal) => Promise<string>;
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
  checkGroups(config.cases);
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
  const read = workloadReader(file);
  const rawConfig = read(resolve(file));
  const config = configSchema.parse(JSON.parse(rawConfig));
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
  checkLimits(options ?? {}, count, measurement === "provider");
  const labels = new Map<string, string>();
  const cases = selected.map((c) => {
    const source = read(path(c.source)),
      label = read(path(c.labels));
    JSON.parse(label);
    labels.set(c.id, label);
    if (
      !source.trim() ||
      sourceRows(source)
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
  const source = config.adapter ? read(path(config.adapter)) : undefined;
  const adapter = hash(source ?? "process-v1");
  // Reject drift before importing an unexpected host adapter. Runtime
  // identity is checked separately once the approved doctor has run.
  const expected = options?.validationParent;
  if (expected && (adapter !== expected.adapter || hash(base) !== expected.sourceHash ||
      hash(verifier) !== expected.verifier))
    throw Error("Validation requires the same baseline, adapter, verifier, task and settings.");
  const reviewing = !options;
  const host = hostPlan(file, rawConfig, config, source, verifier, process.cwd(), read);
  const scope = hostScope.getStore();
  if (scope && !reviewing && !host.authorized)
    throw Error("Execution requires review. Run agent-lab doctor --config FILE on this configuration. Review the listed code and settings before supplying AGENT_LAB_TRUST_DIGEST. See agent-lab guide trust.");
  const sandbox = reviewing ? "static preview" : sandboxIdentity();
  let plugin: Adapter | undefined;
  if (!reviewing && config.adapter && source !== undefined) {
    if (!scope) {
      plugin = await import(pathToFileURL(path(config.adapter)).href + "?v=" + adapter);
    } else if (host.kind === "custom") {
      plugin = await loadHost(path(config.adapter), adapter, timeoutMs, [root, config.settings, base]);
    } else {
      // Use the actual verified snapshot, never a second import from a mutable path.
      const url = "data:text/javascript;base64," + Buffer.from(source).toString("base64");
      plugin = await import(url);
    }
  }
  const runtime = [
    "runner/1",
    sandbox,
    "settings=" + hash(config.settings ?? {}),
    ...(config.hostFiles?.length ? ["hostFiles=" + hash(host.files)] : []),
    reviewing ? "unexecuted" : plugin ? await plugin.doctor(root, config.settings, base) : "process-v1",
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
    host,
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
    host: p.host,
    static: true as const,
    trials: p.common.trials,
    timeoutMs: p.common.timeoutMs,
    measurement: p.common.measurement,
    attemptsPerArm: p.common.cases.length * p.common.trials,
    pairedAttempts: 2 * p.common.cases.length * p.common.trials,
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
  const temp = join(parent, "guest-" + id),
    cwd = join(temp, "job"),
    home = join(temp, "home");
  mkdirSync(temp, { mode: 0o700 });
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
    const launch = (g: Guest, shutdown?: AbortSignal) =>
      execute(g, m.timeoutMs, shutdown ? AbortSignal.any([signal, shutdown]) : signal, raw, p.sandbox);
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
      lstatSync(join(raw, "stderr")).size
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
  // Only a dead, local writer's exact attempt directory may be reclaimed.
  // Old versions used anonymous temporary names, which cannot be attributed.
  if (typeof id !== "string" || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id))
    throw Error("Invalid interrupted attempt ID.");
  const stale = join(location(manifest.id), "guest-" + id);
  if (localDirectory(stale)) rmSync(stale, { recursive: true });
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

export interface Options extends RunLimits {
  validationParent?: Manifest;
  validationKey?: string;
  /** A local version selected by the iteration ledger. Never overwrite project files. */
  baseline?: { code: string; original: string };
  selected?: string;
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
  const variants =
    o.variant === "both" ? (["base", "candidate"] as const) : [o.variant];
  const ids: string[] = o.resume
    ? json(join(location(o.resume), "series.json"))
    : variants.map(() => "exp-" + randomUUID());
  if (
    !Array.isArray(ids) ||
    new Set(ids).size !== ids.length ||
    ids.length !== variants.length ||
    (o.resume && !ids.includes(o.resume))
  )
    throw Error("Resume with the original command and split.");
  const root = location(ids[0]);
  const receipt = join(root, "validation.json");
  const budget = join(root, o.validationKey ? "validation-budget.json" : "token-budget.json");
  // Claim either arm through the same directory before running any resumed
  // adapter. For a new series, first check the complete plan without writing.
  let release: (() => void) | undefined;
  try {
    if (o.resume) {
      release = claimDirectory(root, "Run");
      if (o.validationKey || existsSync(receipt)) {
        if (!o.validationKey || !existsSync(receipt) || json(receipt).key !== o.validationKey)
          throw Error("Resume with verify-fix and the original development bundle, case and required checks.");
      }
      if (!o.onReady && existsSync(join(root, "iteration.json")))
        throw Error("This run belongs to version history. Resume through agent-lab iterate.");
      // Iterations inherit their limit via history. Other collectors require
      // the total explicitly on every subsequent resume of a limited run.
      if (!o.onReady && !o.maxTokens && existsSync(budget))
        throw Error("Resume with an explicit --max-tokens total. Earlier attempts count toward the limit.");
    }
    const p = await prepare(o.config, o.split, o);
    const series =
      ids.length === 2
        ? { base: ids[0], candidate: ids[1], lock: hash(p.candidate) }
        : undefined;
    const manifests = variants.map((v, i) => p.manifest(ids[i], v, series));
    o.onPlan?.(manifests[0], p.config);
    if (o.resume) {
      // Already registered. Check both frozen records before looking for
      // competing exposures and before launching another attempt.
      for (const m of manifests) {
        const path = location(m.id);
        if (Boolean(o.onReady) !== existsSync(join(path, "iteration.json")) ||
            JSON.stringify(json(join(path, "series.json"))) !== JSON.stringify(ids) ||
            JSON.stringify(inspect(m.id).manifest) !== JSON.stringify(m))
          throw Error("Resume refused. Frozen inputs or runtime changed.");
      }
      if (o.split === "final") await withStudyLock(() => requireUnseen(manifests[0]));
      if (!o.onReady && o.maxTokens && !existsSync(budget))
        write(budget, { version: 1, initial: o.maxTokens });
    } else {
      ensureStore();
      // Every collector, including a standalone dev run, publishes through
      // the same short critical section. The first final reserves both arms.
      await withStudyLock(() => {
        requireUnseen(manifests[0]);
        mkdirSync(root, { mode: 0o700 });
        release = claimDirectory(root, "Run");
        if (o.validationKey) write(receipt, { version: 1, key: o.validationKey });
        if (!o.onReady && o.maxTokens) write(budget, { version: 1, initial: o.maxTokens });
        for (const m of manifests) {
          const path = location(m.id);
          if (path !== root) mkdirSync(path, { mode: 0o700 });
          writeFileSync(join(path, ".gitignore"), "*\n", { mode: 0o600, flag: "wx" });
          mkdirSync(join(path, "attempts"), { mode: 0o700 });
          if (o.onReady) write(join(path, "iteration.json"), { version: 1 });
          write(join(path, "manifest.json"), m);
          write(join(path, "series.json"), ids);
        }
      });
    }
    const result = await collect(o, p, ids, manifests);
    // Versioned iterations repeat this check inside their finish transaction.
    // Independent pairs and repair validation settle when collection returns.
    if (o.split === "final" && !o.onReady)
      await withStudyLock(() => requireUnseen(manifests[0]));
    return result;
  } catch (error) {
    if (o.onReady && error instanceof IncomparablePairError)
      throw Error(error.message + ". Runs preserved. Inspect history with the same configuration and close the failed iteration with abandon " + ids[0] + ".");
    throw error;
  } finally {
    release?.();
  }
}

async function collect(o: Options, p: Prepared, ids: string[], manifests: Manifest[]) {
  // Publish the pair receipt only once both manifests are durable, before any attempt.
  o.onReady?.(manifests);
  for (const m of manifests)
    o.onProgress?.({ run: m.id, message: m.variant + " " + m.split });
  // A budget is a stop between attempts. A call or retry can cross it.
  // Charge *all* existing attempts before starting work. This includes failed
  // or interrupted slots, even if earlier slots are missing after recovery.
  let spent = 0;
  function charge(a: Attempt) {
    if (o.maxTokens) spent += a.usage?.totalTokens || Infinity;
  }
  const record = (m: Manifest, caseId: string, trial: number) =>
    join(location(m.id), "attempts", caseId + "-" + trial + ".json");
  if (o.resume) {
    for (const m of manifests)
      for (const c of m.cases)
        for (let trial = 1; trial <= m.trials; trial++) {
          const file = record(m, c.id, trial);
          if (!existsSync(file) && existsSync(file + ".started")) {
            recover(file, m, c.id, trial);
            o.onProgress?.({
              run: m.id,
              message: c.id + " #" + trial + " recovered without repeating",
            });
          }
          if (o.maxTokens && existsSync(file)) charge(attemptSchema.parse(json(file)));
        }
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
          (i + trial + (p.common.seed % 2)) % 2
            ? [...manifests].reverse()
            : manifests;
        for (const m of order) {
          if (controller.signal.aborted) break outer;
          const file = record(m, c.id, trial);
          if (existsSync(file)) continue;
          const marker = file + ".started";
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
            if (controller.signal.aborted || (o.pauseFile && existsSync(o.pauseFile))) break outer;
          }
          if (p.plugin?.stopped?.()) break outer;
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
  const tokenBudget = o.maxTokens
    ? { maxTokens: o.maxTokens, spent: Number.isSafeInteger(spent) ? spent : null, reached: spent >= o.maxTokens }
    : null;
  if (tokenBudget)
    o.onProgress?.({
      run: ids[0],
      message: "Token budget " + (tokenBudget.spent ?? "unknown") + " / " + tokenBudget.maxTokens +
        (spent > tokenBudget.maxTokens && tokenBudget.spent !== null ? " • crossed in the last attempt" : ""),
    });
  return {
    runs,
    budget: tokenBudget,
    preloadMs,
    comparison: runs.length === 2 ? compareRuns(runs[0], runs[1]) : undefined,
  };
}
