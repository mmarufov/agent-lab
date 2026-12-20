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

function exposed(tools, rows, optional) {
  const [tool] = tools;
  if (
    tools.length !== 1 ||
    tool.id !== "lock" ||
    tool.name !== "attachment" ||
    tool.args.file !== "uv.lock" ||
    tool.error !== false ||
    typeof tool.sent !== "string" ||
    tool.result !== tool.sent
  )
    return false;

  // Require an ordered projection, including every package name even for
  // negative lookups. A forged or repeated numbered row cannot add a fact.
  const visible = lines(tool.sent);
  let j = 0;
  for (let i = 0; i < rows.length; i++) {
    if (visible[j] === rows[i]) j++;
    else if (!optional.has(i)) return false;
    else {
      if (visible[j] === "# [download records omitted]") j++;
      while (optional.has(i + 1) && visible[j] !== rows[i + 1]) i++;
    }
  }
  return j === visible.length;
}

export function grade({ source, labels, tools, answer }) {
  const rows = lines(source);
  const { body, optional, count } = inspect(rows, labels);
  const coverage = exposed(tools, rows, optional);
  let values;
  try {
    values = JSON.parse(answer);
  } catch {
    // Invalid model output is a scored failure, not a verifier error.
  }
  const format =
    Array.isArray(values) &&
    values.length === 3 &&
    values.every((v) => v === null || typeof v === "string");
  const correct = format && labels.every((l, i) => values[i] === l.version);
  const citations = correct && coverage;
  const abstained = !answer.trim();
  const unsupported = !abstained && !citations;
  // These links are verifier evidence, not citations written by the model.
  // Absence depends on the complete inventory check, not a single quote.
  const refs = [];
  if (citations) {
    for (const { nameLine, versionLine } of labels) {
      if (nameLine === null) continue;
      for (const line of [nameLine, versionLine])
        refs.push({ line, quote: body[line - 1], toolId: tools[0].id });
    }
  }
  const checks = [
    { name: "format", pass: format, detail: "Bare JSON array of three strings or nulls" },
    { name: "ordered values", pass: correct, detail: "Exact versions and absent names in inventory order" },
    { name: "attachment", pass: coverage, detail: `Returned and sent rows must cover all ${count} package names and preserve non-artifact rows` },
  ];
  return { correct, citations, format, unsupported, abstained, checks, refs };
}

if (import.meta.main)
  console.log(JSON.stringify(grade(JSON.parse(readFileSync(0, "utf8")))));
