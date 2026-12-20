import { lstatSync, mkdirSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { checkForCredentials } from "../../contracts/src/portable";
import type { Comparison } from "../../contracts/src/experiment";
import { proposalSources } from "../../runner/src/trace";

function patchFor(target: string, base: string, diff: string) {
  const parts = target.split("/");
  if (
    isAbsolute(target) ||
    parts.some(
      (p) => !/^[a-zA-Z0-9_.-][a-zA-Z0-9_. -]*$/.test(p) || /[. ]$/.test(p) || /^\.git$/i.test(p),
    )
  )
    throw Error("Use a plain project-relative file path for --target.");
  let path = ".";
  for (const part of parts) {
    path = join(path, part);
    if (lstatSync(path).isSymbolicLink()) throw Error("--target cannot follow symbolic links.");
  }
  const stat = lstatSync(path);
  if (
    !stat.isFile() ||
    stat.size !== Buffer.byteLength(base) ||
    !readFileSync(path).equals(Buffer.from(base))
  )
    throw Error("--target must match the tested parent file byte for byte. Nothing written.");
  // Proposal paths refer to two experimental files. Retarget only the headers
  // of the validated full-file hunk, preserving CRLF and missing final newlines.
  // Old evidence sometimes omitted the patch terminator. The source's
  // own final newline is specified independently by the hunk markers.
  const hunk = diff.split("\n").slice(2).join("\n");
  return `--- a/${target}\t\n+++ b/${target}\t\n` + hunk + (hunk.endsWith("\n") ? "" : "\n");
}

// Only the history review path supplies an acceptance callback. A targeted
// fix can produce a patch without creating a version or touching the journal.
export function writeDraft<T = undefined>(
  comparison: Comparison,
  out: string,
  notes: string,
  target?: string,
  record?: () => T,
) {
  const proposal = comparison.candidate.manifest.proposal;
  if (!proposal) throw Error("This comparison has no tested source patch.");
  const source = proposalSources(proposal);
  const files: Record<string, string> = target
    ? { "change.patch": patchFor(target, source.base, proposal.diff) }
    : { before: source.base, after: source.candidate };
  files["REVIEW.md"] = notes;
  for (const contents of Object.values(files)) checkForCredentials(contents);
  mkdirSync(out, { mode: 0o700 });
  const written: string[] = [];
  let time: T | undefined;
  try {
    for (const [name, contents] of Object.entries(files)) {
      const path = join(out, name);
      writeFileSync(path, contents, { mode: 0o600, flag: "wx" });
      written.push(path);
    }
    time = record?.();
  } catch (error) {
    for (const file of written) unlinkSync(file);
    rmdirSync(out);
    throw error;
  }
  const paths = ["REVIEW.md", ...Object.keys(files).filter((name) => name !== "REVIEW.md")].map(
    (name) => join(out, name),
  );
  return { paths, time };
}
