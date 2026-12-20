import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
export const idFor = (n) => "L" + String(n).padStart(4, "0");

export function prepare(raw, cutoff) {
  const text = new TextDecoder("utf-8", { fatal: true }).decode(raw);
  const lines = text.replace(/\r\n?/g, "\n").replace(/\n$/, "").split("\n");
  if (cutoff !== undefined && !(cutoff > 0 && cutoff < lines.length))
    throw Error("Invalid cutoff");
  const edits = [];
  const source = lines
    .slice(0, cutoff)
    .map((line, i) => {
      const clean = line
        .replace(/(?:\x1b|\^\[)\[[\d;?]*[a-zA-Z]/g, "")
        .replace(
          /[\x00-\x08\x0b-\x1f\x7f\u202a-\u202e\u2066-\u2069\ufeff]/g,
          "",
        )
        .replace(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi, "[email]")
        .replace(
          /(?:gh[pousr]_\w{20,}|github_pat_\w{20,}|AKIA[A-Z\d]{16}|sk-[a-zA-Z\d_-]{24,})/g,
          "[redacted]",
        )
        .replace(/(https?:\/\/[^\s?]+)\?\S+/gi, "$1?[redacted]");
      if (line !== clean) edits.push(i + 1);
      return idFor(i + 1) + " " + clean + "\n";
    })
    .join("");
  return {
    source,
    provenance: {
      rawHash: hash(raw),
      rawBytes: raw.length,
      sourceHash: hash(source),
      bytes: Buffer.byteLength(source),
      rawLines: lines.length,
      cutoff: cutoff ?? null,
      map: "1-based identity after newline normalization",
      editedLines: edits,
    },
  };
}

export function writeCases(root, split, cases) {
  mkdirSync(join(root, split), { recursive: true, mode: 0o700 });
  const write = (name, value) =>
    writeFileSync(
      join(root, name),
      typeof value === "string" ? value : JSON.stringify(value, null, 2) + "\n",
      { mode: 0o600 },
    );
  const index = cases.map(({ id, group, source, labels, provenance }) => {
    if (!/^[a-z0-9-]+$/.test(id)) throw Error("Invalid case ID");
    const path = split + "/" + id;
    write(path + ".log", source);
    write(path + ".json", labels);
    write(path + ".meta.json", provenance);
    return { id, group, split, source: path + ".log", labels: path + ".json" };
  });
  write(split + ".json", index);
}
