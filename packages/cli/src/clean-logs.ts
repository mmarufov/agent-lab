import { lstatSync, readdirSync, unlinkSync } from "node:fs";
import { join, resolve } from "node:path";
import { inspect } from "../../runner/src/run";
import { hash } from "../../runner/src/trace";
import { claimDirectory } from "../../runner/src/writer";
import { invocation } from "./assets";
import { PrivacyError } from "./privacy";

// Only known raw diagnostics. Never remove directories, arbitrary adapter files,
// snapshots, verifiers, attempt records, journals or interruption markers.
const diagnostic = /^(?:(?:filter-)?(?:events\.jsonl|stderr)|error\.txt|calendar-stderr)$/;
const modelLog = /^(?:model|provider(?:-\d+)?|(?:request|stream)-\d+)\.json$/;
const stale = "Preview expired or files changed. Run clean-logs again without --apply.";

function checkDirectory(path: string, optional = false) {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat && optional) return false;
  if (!stat?.isDirectory()) throw new PrivacyError("Expected a local directory without links.");
  return true;
}

function fingerprint(file: string) {
  const stat = lstatSync(file, { bigint: true });
  if (!stat.isFile() || stat.nlink !== BigInt(1))
    throw new PrivacyError("Refusing linked or non-regular files. Review this run privately.");
  return {
    size: Number(stat.size),
    key: [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join(":"),
  };
}

function clean(id: string, apply?: string) {
  if (!/^exp-[a-f0-9-]{36}$/.test(id))
    throw new PrivacyError("Choose one local run ID from agent-lab history.");
  const root = resolve(".agent-lab");
  const run = join(root, id);
  const attempts = join(run, "attempts");
  const diagnostics = join(run, "private");
  const checkParents = () => {
    checkDirectory(root);
    checkDirectory(run);
  };
  checkParents();
  checkDirectory(attempts);
  fingerprint(join(run, "manifest.json"));
  for (const file of readdirSync(attempts)) {
    if (file.endsWith(".json")) fingerprint(join(attempts, file));
    if (file.endsWith(".tmp")) throw new PrivacyError("Finish or recover this run before cleanup.");
  }
  const record = inspect(id);
  if (record.attempts.length !== record.manifest.cases.length * record.manifest.trials)
    throw new PrivacyError("Finish or recover this run before cleanup.");

  const logs = [];
  const counts = { diagnostics: 0, model: 0, events: 0 };
  let bytes = 0;
  if (checkDirectory(diagnostics, true)) {
    for (const attempt of record.attempts) {
      // inspect verifies the attempt ID grammar and its tie to this manifest.
      const dir = join(diagnostics, attempt.id);
      if (!checkDirectory(dir, true)) continue;
      for (const name of readdirSync(dir).sort()) {
        const model = modelLog.test(name);
        if (!model && !diagnostic.test(name)) continue;
        const path = join(dir, name);
        const { size, key } = fingerprint(path);
        logs.push({ path, key, dir });
        bytes += size;
        if (model) counts.model++;
        else if (name.endsWith(".jsonl")) counts.events++;
        else counts.diagnostics++;
      }
    }
  }

  const digest = hash({ run, manifest: hash(record.manifest), attempts: record.attempts.map(a => a.evidence), logs });
  if (apply !== undefined) {
    if (apply !== digest || !logs.length) throw new PrivacyError(stale);
    const owner = record.manifest.series?.base ?? id;
    if (!/^exp-[a-f0-9-]{36}$/.test(owner)) throw new PrivacyError(stale);
    checkDirectory(root);
    const release = claimDirectory(join(root, owner), "Run");
    try {
      for (const log of logs) {
        checkParents();
        checkDirectory(diagnostics);
        checkDirectory(log.dir);
        if (fingerprint(log.path).key !== log.key) throw new PrivacyError(stale);
        unlinkSync(log.path);
      }
    } finally {
      release();
    }
  }
  const preview = apply === undefined;
  const result = {
    preview, files: logs.length, bytes, counts,
    ...(preview && logs.length ? { digest } : {}),
  };
  return {
    result,
    exitCode: 0,
    text: [
      (preview ? "Preview • " : "Removed • ") + logs.length + " raw logs • " + bytes + " bytes",
      counts.model + " model logs • " + counts.events + " event streams • " + counts.diagnostics + " diagnostics",
      "Recorded attempts, private inputs and grades remain. Raw logs may be needed for an independent audit.",
      ...(preview && logs.length ? [
        "After review, permanently remove these logs with",
        invocation + " clean-logs " + id + " --apply " + digest,
      ] : []),
    ].join("\n"),
  };
}

export function cleanLogs(id: string, apply?: string) {
  try {
    return clean(id, apply);
  } catch (error) {
    if (error instanceof PrivacyError) throw error;
    throw new PrivacyError(
      "Cannot verify or clean this run. Check local files and permissions, then preview again.",
    );
  }
}
