import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { isUtf8 } from "node:buffer";

// Source identities use the untouched bytes. Only logical line comparisons
// normalize line terminators. Retain whitespace and embedded carriage returns.
export function sourceRows(text: string) {
  return text.replace(/\r?\n$/, "").split(/\r?\n/);
}

const MiB = 1024 * 1024;

// Use a checked descriptor so a file growing during a preview cannot force
// unbounded allocation. Nothing in a config can opt into a wider read root.
export function boundedFile(path: string, limit = 16 * MiB) {
  if (!lstatSync(path).isFile()) throw Error("Expected a regular file without links.");
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = fstatSync(fd);
    if (!info.isFile() || info.size > limit) throw Error("Input is too large or is not a regular file.");
    const bytes = Buffer.alloc(info.size);
    let total = 0;
    while (total < info.size) {
      const count = readSync(fd, bytes, total, info.size - total, total);
      if (!count) throw Error("Input changed while reading.");
      total += count;
    }
    if (fstatSync(fd).size !== total) throw Error("Input changed while reading.");
    return bytes;
  } finally {
    closeSync(fd);
  }
}

export function workloadReader(file: string) {
  const root = dirname(resolve(file));
  const roots = [root];
  if (dirname(root) === root) throw Error("Choose a configuration in a project directory.");
  const extra = process.env.AGENT_LAB_INPUT_ROOT;
  if (extra) {
    if (!isAbsolute(extra) || dirname(resolve(extra)) === resolve(extra))
      throw Error("AGENT_LAB_INPUT_ROOT must name an absolute project directory.");
    roots.push(resolve(extra));
  }
  const cache = new Map<string, string>();
  let remaining = 64 * MiB;
  return (name: string) => {
    const path = resolve(root, name);
    const cached = cache.get(path);
    if (cached !== undefined) return cached;
    const local = roots.some(base => {
      const rel = relative(base, path);
      return rel !== ".." && !rel.startsWith(".." + sep) && !isAbsolute(rel) &&
        realpathSync(path) === resolve(realpathSync(base), rel);
    });
    if (!local)
      throw Error("Input is linked or outside the configuration directory. See agent-lab guide trust.");
    const bytes = boundedFile(path, Math.min(remaining, 16 * MiB));
    remaining -= bytes.length;
    if (!isUtf8(bytes) || bytes.includes(0)) throw Error("Expected UTF-8 text without NUL bytes.");
    const text = bytes.toString("utf8");
    cache.set(path, text);
    return text;
  };
}
