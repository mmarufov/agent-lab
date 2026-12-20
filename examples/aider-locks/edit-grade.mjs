// Standalone host verifier. The runner copies only this file into each attempt.
import { readFileSync } from "node:fs";

const prefix = (n) => "L" + String(n).padStart(4, "0") + " ";
const lines = (text) => text.replace(/\n$/, "").split("\n");

// Check the independent TOML labels against uv's generated layout. Only a
// package header can introduce a name, never a dependency or wheel filename.
function inspect(rows, labels) {
  const body = rows.map((row, i) => {
    const id = prefix(i + 1);
    if (!row.startsWith(id)) throw Error("Invalid source numbering");
    return row.slice(id.length);
  });
  if (
    !Array.isArray(labels) ||
    labels.length !== 3 ||
    labels.some(
      (l) => typeof l.name !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(l.name),
    ) ||
    new Set(labels.map((l) => l.name)).size !== 3 ||
    labels.filter((l) => l.version !== null).length < 2 ||
    body[0] !== "# Inventory: " + labels.map((l) => l.name).join(", ")
  )
    throw Error("Invalid inventory or labels");

  const entries = [];
  const optional = new Set();
  let inPackage = false;
  for (let i = 0; i < body.length; i++) {
    const row = body[i];
    if (row.startsWith("[")) inPackage = row === "[[package]]";
    if (!inPackage) continue;
    if (row === "[[package]]") {
      const name = /^name = "([^"]+)"$/.exec(body[i + 1])?.[1];
      if (!name) throw Error("Missing package name");
      entries.push({ name, nameLine: i + 2 });
    } else if (/^sdist = \{.*\}$/.test(row) || /^wheels = \[.*\]$/.test(row)) {
      optional.add(i);
    } else if (row === "wheels = [") {
      optional.add(i);
      while (body[i + 1]?.trimStart().startsWith("{")) optional.add(++i);
      if (body[i + 1] !== "]") throw Error("Unexpected wheels layout");
      optional.add(++i);
    }
  }

  for (const { name, version, nameLine, versionLine } of labels) {
    const matches = entries.filter((entry) => entry.name === name);
    if (version === null) {
      if (matches.length || nameLine !== null || versionLine !== null)
        throw Error("Invalid missing-package label");
    } else if (
      matches.length !== 1 ||
      matches[0].nameLine !== nameLine ||
      versionLine !== nameLine + 1 ||
      typeof version !== "string" ||
      !version.trim() ||
      body[versionLine - 1] !== 'version = "' + version + '"'
    )
      throw Error("Version label contradicts package entry");
  }
  return { body, optional, count: entries.length };
}

const notice = "# [download records omitted]";
const header = "# Runtime constraints";
const initial = "0.0.0";

function constraints(labels, before) {
  const pins = labels.map(({ name, version }) =>
    name + "==" + (before ? initial : version ?? initial),
  );
  return [header, ...pins, ""].join("\n");
}

function hasFormat(answer, labels) {
  const rows = answer.split("\n");
  return (
    rows.length === 5 &&
    rows[0] === header &&
    rows[4] === "" &&
    labels.every(({ name }, i) => {
      const prefix = name + "==";
      const pin = rows[i + 1];
      return pin.startsWith(prefix) && /^[a-zA-Z0-9][a-zA-Z0-9.!+_-]*$/.test(pin.slice(prefix.length));
    })
  );
}

function attachment(tool, id, file) {
  return tool.id === id && tool.name === "attachment" &&
    tool.args.file === file && tool.error === false &&
    typeof tool.sent === "string" && tool.result === tool.sent;
}

// Rebuild the permitted mapping from the numbered source. A null replaces a
// whole run of download fields. No null can stand for a package or an input pin.
function exposed(tools, before, { body, optional }, finalLF) {
  const [lock, pins] = tools;
  if (
    tools.length !== 2 ||
    !attachment(lock, "lock", "uv.lock") ||
    !attachment(pins, "before", "constraints.txt") ||
    pins.sent !== before ||
    !Array.isArray(lock.args.sourceLines)
  ) return false;

  const map = lock.args.sourceLines;
  const compact = map.includes(null);
  const expected = [];
  // Row 1 is the inventory query, not part of the raw uv.lock.
  for (let i = 1; i < body.length; i++) {
    if (compact && optional.has(i)) {
      if (expected.at(-1) !== null) expected.push(null);
    } else expected.push(i + 1);
  }
  if (map.length !== expected.length || expected.some((n, i) => map[i] !== n))
    return false;
  const rows = expected.map((n) => n === null ? notice : body[n - 1]);
  return lock.sent === rows.join("\n") + (finalLF ? "\n" : "");
}

export function grade({ source, labels, answer, tools }) {
  const inventory = inspect(lines(source), labels);
  const before = constraints(labels, true);
  const format = hasFormat(answer, labels);
  const correct = format && answer === constraints(labels, false);
  const coverage = exposed(tools, before, inventory, source.endsWith("\n"));
  const citations = correct && coverage;
  const abstained = !correct && answer === before;
  const unsupported = !abstained && !citations;
  const refs = [];
  if (citations) {
    for (const { nameLine, versionLine } of labels) {
      if (nameLine === null) continue;
      for (const line of [nameLine, versionLine])
        refs.push({ line, quote: inventory.body[line - 1], toolId: "lock" });
    }
  }
  const checks = [
    { name: "format", pass: format, detail: "Header, three ordered pins and final LF" },
    { name: "disk", pass: correct, detail: "Exact constraints.txt contents, including unchanged absent pins" },
    { name: "attachments", pass: coverage, detail: "Original constraints and mapped uv.lock rows returned and sent intact" },
  ];
  return { correct, citations, format, unsupported, abstained, checks, refs };
}

if (import.meta.main)
  console.log(JSON.stringify(grade(JSON.parse(readFileSync(0, "utf8")))));
