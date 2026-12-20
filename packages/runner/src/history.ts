import { hostname } from "node:os";
import { randomUUID } from "node:crypto";
import {
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join, relative, resolve } from "node:path";
import { z } from "zod";
import { manifestSchema, type Manifest, type Comparison } from "../../contracts/src/experiment";
import { hash, proposalSources } from "./trace";
import { decide, harms, type Decision } from "./decision";
import { compare, run, type Options } from "./run";

// The project only stores receipts. Both exact entry points, including a
// missing final newline, already live inside the sealed full-file proposal.
const rationale = z.string().trim().min(1).max(500).optional();
const action = z.discriminatedUnion("op", [
  z.strictObject({
    op: z.literal("start"),
    base: z.string(),
    candidate: z.string(),
    seal: z.string(),
    maxTokens: z.number().int().positive().optional(),
  }),
  z.strictObject({
    op: z.literal("finish"),
    comparison: z.string(),
    action: z.enum(["promote", "reject", "hold"]),
  }),
  z.strictObject({ op: z.literal("select"), version: z.string(), reason: rationale }),
  z.strictObject({ op: z.literal("accept"), version: z.string(), comparison: z.string() }),
  z.strictObject({ op: z.literal("budget"), maxTokens: z.number().int().positive() }),
  z.strictObject({ op: z.literal("abandon"), base: z.string(), reason: rationale }),
]);
const receipt = z.strictObject({
  version: z.literal(1),
  time: z.iso.datetime(),
  previous: z.string(),
  event: action,
  checksum: z.string(),
});
type Event = z.infer<typeof action>;
type Version = {
  name: string;
  digest: string;
  from: string;
  parent: string | null;
  acceptedAt?: string;
};
type Iteration = {
  reason?: string;
  parent: string;
  time: string;
  base: string;
  candidate: string;
  digest: string;
  hypothesis: string;
  split: string;
  status: "pending" | "abandoned" | Decision["action"];
  completed: number;
  planned: number;
  observedHarm: boolean;
  maxTokens?: number;
  spendUnknown?: boolean;
  decision?: Decision;
  version?: string;
};

function projectDir(config: string) {
  const key = hash(relative(process.cwd(), resolve(config)));
  return resolve(".agent-lab", "history", key);
}
function regularDir(path: string) {
  if (!lstatSync(path).isDirectory())
    throw Error("Expected a local history directory, not a link.");
}
// Publish a unique owner before checking peers. Concurrent contenders can
// both back off, but cannot both enter. Never remove another writer's file.
// A crash leaves a marker whose PID is no longer live on this host.
function claimWriter(config: string) {
  const dir = projectDir(config);
  for (const path of [resolve(".agent-lab"), resolve(".agent-lab/history"), dir]) {
    mkdirSync(path, { recursive: true, mode: 0o700 });
    regularDir(path);
  }
  const host = hash(hostname());
  const claim = "writer-" + host + "-" + process.pid + "-" + randomUUID() + ".tmp";
  const path = join(dir, claim);
  writeFileSync(path, "", { mode: 0o600, flag: "wx" });
  const release = () => unlinkSync(path);
  try {
    for (const file of readdirSync(dir)) {
      if (file === claim) continue;
      const match = /^writer-([0-9a-f]{64})-([1-9]\d*)-[0-9a-f-]{36}\.tmp$/.exec(file);
      if (!match) continue;
      if (match[1] !== host)
        throw Error(
          "Check the unfinished iteration on its original machine before changing history.",
        );
      try {
        process.kill(Number(match[2]), 0);
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === "ESRCH") continue;
        throw err;
      }
      throw Error(
        "Iteration active in process " +
          match[2] +
          ". Wait for it to stop before resuming or abandoning.",
      );
    }
    return release;
  } catch (err) {
    release();
    throw err;
  }
}
function seal(manifests: Manifest[]) {
  return hash(manifests.map((m) => hash(m)));
}
function available(c: Comparison) {
  return c.base.attempts.length + c.candidate.attempts.length;
}
function cases(m: Manifest) {
  return m.cases.flatMap((c) => ["group:" + c.group.toLowerCase(), "source:" + c.sourceHash]);
}
// The workload and number of repetitions can grow. The scoring rule,
// provider, model, task, and shared code must stay comparable.
export function experimentContext(m: Manifest) {
  return hash([
    m.task,
    m.objective,
    m.verifier,
    m.adapter,
    m.measurement,
    m.runtime,
    m.timeoutMs,
    m.seed,
  ]);
}

function checkSelection(previous: Iteration[], parent: string, digest: string | undefined) {
  const latest = previous.at(-1);
  if (
    !latest ||
    latest.parent !== parent ||
    latest.split !== "dev" ||
    latest.digest !== digest ||
    latest.status !== "hold" ||
    !latest.decision ||
    latest.decision.metrics.base.tokens === null ||
    latest.decision.metrics.candidate.tokens === null ||
    latest.decision.metrics.candidate.verified === 0 ||
    !latest.decision.evidence.measured ||
    !latest.decision.evidence.labeled ||
    latest.decision.evidence.measurement !== "provider" ||
    latest.decision.metrics.timeChange === null ||
    latest.decision.metrics.tokenChange === null ||
    previous.some(
      (i) =>
        i.parent === parent &&
        i.digest === digest &&
        (i.observedHarm || i.status === "reject" || i.split === "final"),
    )
  ) {
    throw Error(
      "First use iterate on dev with this exact candidate and a trusted provider. Resolve losses and missing measurements before a fresh final.",
    );
  }
}

// A bare pair/run lives outside the version journal. Check those manifests
// too so renaming a config or a group cannot recycle a seen test input.
export function requireUnseen(m: Manifest) {
  const keys = new Set(cases(m));
  const root = resolve(".agent-lab");
  for (const id of readdirSync(root)) {
    if (!/^exp-[0-9a-f-]{36}$/.test(id)) continue;
    if (id === m.series?.base || id === m.series?.candidate) continue;
    const path = join(root, id, "manifest.json");
    if (!existsSync(path)) continue;
    regularDir(join(root, id));
    if (!lstatSync(path).isFile()) throw Error("Invalid local manifest.");
    const old = manifestSchema.parse(JSON.parse(readFileSync(path, "utf8")));
    if (
      old.cases.some(
        (c) =>
          keys.has("source:" + c.sourceHash) ||
          (old.task === m.task && keys.has("group:" + c.group.toLowerCase())),
      )
    )
      throw Error(
        "Final evaluation needs fresh groups and sources. A previous local run already used this workload.",
      );
  }
}

function development(m: Manifest, prior: Set<string>) {
  if (m.split !== "dev") return;
  const next = new Set(m.cases.map((c) => hash([c.group, c.id, c.sourceHash, c.labelsHash])));
  for (const key of prior)
    if (!next.has(key))
      throw Error(
        "A development case was removed or changed. Keep existing controls and add new cases, or use a new config.",
      );
  for (const key of next) prior.add(key);
}

function replay(config: string, reviewing?: string) {
  const dir = projectDir(config);
  const dirs = [resolve(".agent-lab"), resolve(".agent-lab/history"), dir];
  for (const path of dirs) if (existsSync(path)) regularDir(path);
  const names = existsSync(dir)
    ? readdirSync(dir)
        .filter((n) => !n.endsWith(".tmp"))
        .sort()
    : [];
  const versions: Version[] = [];
  const iterations: Iteration[] = [];
  const selections: { time: string; version: string; previous: string; reason?: string }[] = [];
  const used = new Set<string>(),
    controls = new Set<string>();
  let head = hash(relative(process.cwd(), resolve(config)));
  let current = "v1";
  let environment: string | undefined;
  let active: Comparison | undefined;
  let reviewed: Comparison | undefined;

  const name = (i: number) => String(i + 1).padStart(9, "0") + ".json";
  const fail = (): never => {
    throw Error("History is inconsistent. Keep the records and inspect the original pair.");
  };
  for (const [i, file] of names.entries()) {
    const path = join(dir, file);
    if (file !== name(i) || !lstatSync(path).isFile()) fail();
    const { checksum, ...record } = receipt.parse(JSON.parse(readFileSync(path, "utf8")));
    if (head !== record.previous || hash(record) !== checksum) fail();
    head = checksum;
    const e = record.event;
    if (e.op === "accept") {
      const version = versions.find(v => v.name === current) ?? fail();
      const saved = iterations.find(i => i.version === current);
      if (active || version.acceptedAt || e.version !== current ||
          saved?.decision?.evidence.comparison !== e.comparison) fail();
      version.acceptedAt = record.time;
    } else if (e.op === "select") {
      if (active || !versions.some((v) => v.name === e.version)) fail();
      selections.push({
        time: record.time,
        previous: current,
        version: e.version,
        reason: e.reason,
      });
      current = e.version;
    } else if (e.op === "start") {
      if (active) fail();
      active = compare(e.base, e.candidate);
      const a = active.base.manifest,
        b = active.candidate.manifest;
      if (!b.series || seal([a, b]) !== e.seal) fail();
      if (!versions.length)
        versions.push({ name: current, digest: a.base, from: b.id, parent: null });
      if (versions.find((v) => v.name === current)?.digest !== a.base) fail();
      environment ??= experimentContext(a);
      if (experimentContext(a) !== environment) fail();
      development(a, controls);
      if (a.split === "final") {
        if (cases(a).some((key) => used.has(key))) fail();
        checkSelection(iterations, current, b.sourceHash);
      }
      for (const key of cases(a)) used.add(key);
      iterations.push({
        parent: current,
        time: record.time,
        base: a.id,
        candidate: b.id,
        digest: b.sourceHash,
        hypothesis: b.proposal!.hypothesis,
        split: a.split,
        status: "pending",
        maxTokens: e.maxTokens,
        spendUnknown: [active.base, active.candidate].some((run) =>
          run.attempts.some((t) => !t.usage?.totalTokens),
        ),
        observedHarm: Object.values(harms(active)).some(Boolean),
        completed: available(active),
        planned: 2 * active.expected,
      });
    } else {
      const c = active ?? fail();
      const last = iterations[iterations.length - 1];
      if (e.op === "budget") {
        last.maxTokens = e.maxTokens;
        continue;
      }
      if (e.op === "abandon") {
        if (last.base !== e.base) fail();
        last.status = "abandoned";
        last.reason = e.reason;
      } else {
        if (e.comparison !== c.id || last.completed !== last.planned) fail();
        const decision = decide(c);
        if (decision.action !== e.action) fail();
        last.decision = decision;
        last.status = e.action;
        if (e.action === "promote") {
          const next = "v" + (versions.length + 1);
          versions.push({ name: next, digest: last.digest, from: last.candidate, parent: current });
          last.version = current = next;
          if (next === reviewing) reviewed = c;
        }
      }
      active = undefined;
    }
  }
  // Publish only at the next unused slot. Two operators reading the same head
  // cannot both start a trial, finish an iteration or advance the baseline.
  function append(event: Event) {
    for (const path of dirs) {
      mkdirSync(path, { recursive: true, mode: 0o700 });
      regularDir(path);
    }
    const record = { version: 1, time: new Date().toISOString(), previous: head, event };
    const row = receipt.parse({ ...record, checksum: hash(record) });
    const tmp = join(dir, randomUUID() + ".tmp");
    writeFileSync(tmp, JSON.stringify(row) + "\n", { mode: 0o600, flag: "wx", flush: true });
    try {
      linkSync(tmp, join(dir, name(names.length)));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "EEXIST")
        throw Error("History changed during this operation. Run agent-lab history.");
      throw err;
    } finally {
      unlinkSync(tmp);
    }
    head = row.checksum;
    names.push(name(names.length));
    return record.time;
  }
  const pending = active?.base.manifest.id ?? null;
  return {
    versions,
    iterations,
    selections,
    current: versions.length ? current : null,
    reviewed,
    pending,
    used,
    append,
    environment,
    controls,
  };
}

export function history(config: string) {
  const { versions, iterations, selections, current, pending } = replay(config);
  return { current, versions, iterations, selections, pending };
}

// A portable comparison alone cannot prove a local version or its parent.
export function reviewVersion(config: string, version: string) {
  const { current, versions, reviewed, pending, append } = replay(config, version);
  if (pending) throw Error("Resolve the pending iteration first.");
  const saved = versions.find((v) => v.name === version);
  const parent = saved?.parent;
  if (!parent || current !== version || !reviewed)
    throw Error("Review the current promoted version from agent-lab history. v1 is the original.");
  // Record the first successful export only. Appending against the same
  // journal head rejects a concurrent selection or a new iteration.
  const accept = () =>
    (saved.acceptedAt ??= append({ op: "accept", version, comparison: reviewed.id }));
  return { parent, comparison: reviewed, acceptedAt: saved.acceptedAt, accept };
}

function source(project: ReturnType<typeof replay>, id: string) {
  const version = project.versions.find((v) => v.name === id);
  const it = project.iterations.find((row) => row.candidate === (version?.from ?? id));
  if (!it) throw Error("Unknown version or candidate ID. Run agent-lab history.");
  const pair = compare(it.base, it.candidate);
  const code = proposalSources(pair.candidate.manifest.proposal!);
  const contents = id === "v1" ? code.base : code.candidate;
  if (hash(contents) !== (version?.digest ?? it.digest)) throw Error("Snapshot digest changed.");
  return contents;
}

export function restore(config: string, id: string, out: string) {
  const code = source(replay(config), id);
  writeFileSync(out, code, { mode: 0o600, flag: "wx" });
  return { id, out, digest: hash(code) };
}

export function select(config: string, version: string, reason?: string) {
  const project = replay(config);
  if (project.pending) throw Error("Resolve the pending iteration first.");
  if (!project.versions.some((v) => v.name === version))
    throw Error("Select a saved version from agent-lab history.");
  if (project.current !== version)
    project.append({ op: "select", version, reason: rationale.parse(reason) });
  return { previous: project.current, current: version };
}

export function abandon(config: string, base: string, reason?: string) {
  const release = claimWriter(config);
  try {
    const project = replay(config);
    if (project.pending !== base)
      throw Error("Expected the pending baseline run ID from agent-lab history.");
    project.append({ op: "abandon", base, reason: rationale.parse(reason) });
    return { abandoned: base, current: project.current };
  } finally {
    release();
  }
}

type IterationOptions = Pick<
  Options,
  "config" | "split" | "resume" | "pauseFile" | "maxAttempts" | "maxTokens" | "onProgress"
> & { continueFrom?: string };
export async function iterate(o: IterationOptions) {
  const release = claimWriter(o.config);
  try {
    return await collect(o);
  } finally {
    release();
  }
}

async function collect(o: IterationOptions) {
  const project = replay(o.config);
  const latest = project.iterations.at(-1);
  const current = project.current ?? "v1";
  if (o.continueFrom && (o.resume || o.split === "final" || o.continueFrom !== project.current))
    throw Error("--continue-from must name the current baseline for a fresh development iteration.");
  if (project.pending) {
    if (!o.resume || (o.resume !== project.pending && o.resume !== latest?.candidate))
      throw Error(
        "Pending iteration. Resume with --split " +
          latest!.split +
          " --resume " +
          project.pending +
          " or abandon it explicitly.",
      );
  } else if (o.resume) {
    throw Error("No pending iteration to resume. Run agent-lab history.");
  }
  const final = o.split === "final";
  if (final && !o.resume) checkSelection(project.iterations, current, latest?.digest);
  if (latest?.version === current && !o.continueFrom)
    throw Error(
      `Ask the developer before testing another change. Run agent-lab review ${current} with the same config. ` +
      `Only after approval, add --continue-from ${current} to the next dev iteration. No attempts started.`,
    );
  const maxTokens = o.maxTokens ?? (o.resume ? latest?.maxTokens : undefined);
  const { comparison, preloadMs } = await run({
    ...o,
    variant: "both",
    maxTokens,
    selected: final ? latest?.digest : undefined,
    baseline: project.current
      ? { original: project.versions[0].digest, code: source(project, current) }
      : undefined,
    onPlan: (m, config) => {
      if (project.environment && experimentContext(m) !== project.environment)
        throw Error(
          "Scoring, model, task or runtime changed. Restore the original settings or use a separate config.",
        );
      development(m, project.controls);
      if (o.resume || m.split !== "final") return;
      if (m.trials < 2 || new Set(m.cases.map((row) => row.group.toLowerCase())).size < 2)
        throw Error(
          "Final iteration requires at least two trials per case and two independent groups. No attempts started.",
        );
      requireUnseen(m);
      const dev = new Set(config.cases.filter((c) => c.split !== "final").map((c) => c.group.toLowerCase()));
      if (m.cases.some((c) => dev.has(c.group.toLowerCase())) || cases(m).some((k) => project.used.has(k)))
        throw Error(
          "Final evaluation needs fresh groups and sources. Use development cases for iteration.",
        );
    },
    onReady: (manifests) => {
      if (o.resume && maxTokens && maxTokens !== latest?.maxTokens)
        project.append({ op: "budget", maxTokens });
      if (!o.resume)
        project.append({
          op: "start",
          base: manifests[0].id,
          candidate: manifests[1].id,
          seal: seal(manifests),
          maxTokens,
        });
    },
  });
  const c = comparison!;
  const decision = decide(c);
  const pending = available(c) < 2 * c.expected;
  if (!pending) project.append({ op: "finish", comparison: c.id, action: decision.action });
  const next =
    decision.action === "promote" ? "v" + (Math.max(1, project.versions.length) + 1) : current;
  const measured = [...c.base.attempts, ...c.candidate.attempts];
  const spent = measured.every((a) => a.usage?.totalTokens)
    ? measured.reduce((n, a) => n + a.usage!.totalTokens, 0)
    : null;
  const budget = maxTokens
    ? { maxTokens, spent, reached: spent === null || spent >= maxTokens }
    : null;
  return {
    comparison: c,
    result: {
      preloadMs,
      budget,
      previous: current,
      current: next,
      pending: pending ? c.base.manifest.id : null,
      decision,
    },
  };
}
