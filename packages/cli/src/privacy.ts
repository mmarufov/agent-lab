import { existsSync, lstatSync, realpathSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { basename, dirname, join, resolve, sep } from "node:path";
import type { Comparison, Totals } from "../../contracts/src/experiment";
import { verifyBundle } from "../../runner/src/bundle";
import { gate } from "../../runner/src/gate";

// Never redact a copy of the comparison. Every new field on a trace, grade,
// case, adapter or manifest must remain private unless explicitly added here.
function counts(totals: Totals) {
  return {
    attempts: totals.attempts,
    verified: totals.verified,
    unsupported: totals.unsupported,
    timeouts: totals.timeouts,
    calls: totals.calls,
    tools: totals.tools,
    tokens: totals.tokens,
    elapsedMs: totals.elapsedMs,
  };
}

function aggregate(c: Comparison) {
  const { delta } = gate(c).result;
  return {
    version: 1,
    // This is a closed schema enum. Never include arbitrary split or task names.
    measurement: c.base.manifest.measurement,
    expected: c.expected,
    scored: delta.scored,
    unscored: c.expected - delta.scored,
    fixed: delta.fixed.length,
    lost: delta.lost.length,
    sameReplyDifferentEffects: delta.sameReplyDifferentEffects.length,
    base: counts(c.totals.base),
    candidate: counts(c.totals.candidate),
  };
}

// Diagnostics from a broken bundle (including schema errors) can contain an
// input sample, a private name or an absolute path. Share no dynamic errors.
export class PrivacyError extends Error {}

export function share(bundle: string, out?: string) {
  let result: ReturnType<typeof aggregate>;
  try {
    result = aggregate(verifyBundle(bundle));
  } catch {
    throw new PrivacyError(
      "Cannot verify this comparison. Check it privately with agent-lab verify-bundle.",
    );
  }
  const text = JSON.stringify(result, null, 2);
  if (out) {
    try {
      writeFileSync(out, text + "\n", { flag: "wx", mode: 0o600 });
    } catch {
      throw new PrivacyError("Cannot save the summary. Choose a new file in a writable folder.");
    }
  }
  return { result, text, exitCode: 0 };
}

function needsWarning(path: string) {
  const store = resolve(".agent-lab");
  try {
    if (!lstatSync(store).isDirectory()) return true;
    const parent = dirname(path);
    if (!existsSync(parent)) return true;
    const directory = realpathSync.native(parent);
    if (!(directory + sep).startsWith(store + sep)) return true;
    // Only suppress the warning if Git itself confirms the destination is
    // ignored. A preexisting file, a negation, or a tracked path can differ.
    const ignored = spawnSync("git", [
      "--no-optional-locks", "-c", "core.fsmonitor=false",
      "check-ignore", "--quiet", "--", join(directory, basename(path)),
    ], {
      stdio: "ignore", timeout: 2000, killSignal: "SIGKILL",
      env: { NODE_ENV: "production", PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" },
    });
    return ignored.status !== 0;
  } catch {
    return true;
  }
}

export function warnPrivateOutput(
  command: string,
  options: {
    out?: string;
    bundle?: string;
    draft?: string;
    junit?: string;
    jsonl?: boolean;
    json?: boolean;
  },
) {
  if (command === "share" || command === "demo") return;
  const outputs = [options.out, options.bundle, options.draft, options.junit];
  if (!outputs.some(path => path && needsWarning(path))) return;
  const message =
    "Private output may be tracked by Git. Check it before committing or sharing. " +
    "Use agent-lab share BUNDLE for aggregate metrics.";
  console.error(options.jsonl || options.json
    ? JSON.stringify({ version: 1, warning: message })
    : message);
}
