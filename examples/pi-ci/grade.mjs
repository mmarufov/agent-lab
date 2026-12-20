// Host-only verifier. No model, external state, or candidate code.
import { readFileSync } from "node:fs";

const outcomes = ["failed", "healthy", "insufficient"];
const object = (value) =>
  value && typeof value === "object" && !Array.isArray(value);
const keys = (value, names) =>
  object(value) && Object.keys(value).sort().join(" ") === names;
const idFor = (n) => "L" + String(n).padStart(4, "0");

function parse(answer) {
  const text = answer.trim();
  const fenced = /^```(?:json)?\s*\n([\s\S]+)\n```$/i.exec(text);
  const json = fenced?.[1] ?? text;
  try {
    const value = JSON.parse(json);
    const entries = Array.isArray(value?.evidence) ? value.evidence : [];
    // Count structural colons outside JSON strings. A duplicate key would
    // otherwise silently replace a contradictory outcome or quote.
    const fields =
      json.replace(/"(?:[^"\\]|\\.)*"/gs, "").split(":").length - 1;
    const valid =
      keys(value, "evidence outcome") &&
      outcomes.includes(value.outcome) &&
      fields === 2 + 2 * entries.length &&
      entries.length > 0 &&
      entries.every(
        (e) =>
          keys(e, "line quote") &&
          typeof e.line === "string" &&
          /^L\d{4,}$/.test(e.line) &&
          typeof e.quote === "string" &&
          e.quote.trim().length > 0 &&
          !/[\r\n]/.test(e.quote),
      );
    if (valid)
      return {
        outcome: value.outcome,
        entries,
        format:
          !fenced &&
          entries.every(
            (e) => [...e.quote].length >= 4 && [...e.quote].length <= 320,
          ),
      };
  } catch {
    /* An invalid response is a scored failure. */
  }
  return { outcome: null, entries: [], format: false };
}

function visible(text, line) {
  // read emits plain lines. grep may prepend a path and line number.
  return (
    typeof text === "string" &&
    text
      .split(/\r?\n/)
      .some(
        (row) =>
          row === line ||
          (row.endsWith(line) &&
            /[:\-]\d+[:\-] $/.test(row.slice(0, -line.length))),
      )
  );
}

export function grade({ source, labels, answer, tools }) {
  const rows = source.replace(/\n$/, "").split("\n");
  if (rows.some((row, i) => !row.startsWith(idFor(i + 1) + " ")))
    throw Error("Invalid source numbering");
  if (
    !outcomes.includes(labels.outcome) ||
    !Array.isArray(labels.facts) ||
    !labels.facts.length
  )
    throw Error("Missing rubric");
  const { outcome, entries, format } = parse(answer);
  const checks = [],
    refs = [];
  function check(name, pass, detail) {
    checks.push({ name, pass, detail });
    return pass;
  }
  const match = check(
    "outcome",
    outcome === labels.outcome,
    outcome ?? "No unambiguous answer",
  );
  const facts = labels.facts.map((fact) => {
    if (
      !fact.any.length ||
      fact.any.some(
        ([n, s]) =>
          !Number.isSafeInteger(n) ||
          typeof s !== "string" ||
          !s.trim() ||
          !rows[n - 1]?.slice(idFor(n).length + 1).includes(s),
      )
    )
      throw Error("Rubric contradicts source");
    return check(
      fact.name,
      fact.any.some(([, s]) => entries.some((e) => e.quote.includes(s))),
      "Required text in answer",
    );
  });
  const correct = match && facts.every(Boolean);
  const links = entries.map(({ line, quote }) => {
    const n = Number(line.slice(1)),
      row = rows[n - 1];
    const exact = Boolean(
      row && line === idFor(n) && row.slice(line.length + 1).includes(quote),
    );
    const tool =
      exact &&
      tools.find(
        (t) =>
          !t.error &&
          ["read", "grep"].includes(t.name) &&
          visible(t.result, row) &&
          visible(t.sent, row),
      );
    if (tool) refs.push({ line: n, quote, toolId: tool.id });
    const relevant = labels.facts.some((f) =>
      f.any.some(([i, s]) => i === n && quote.includes(s)),
    );
    return check(
      "citation " + line,
      Boolean(tool && relevant),
      !exact
        ? "Quote differs from source"
        : !tool
          ? "Full line missing from returned or sent evidence"
          : !relevant
            ? "Outside accepted evidence"
            : "Source, result and request agree",
    );
  });
  const covered = labels.facts.every((f) =>
    f.any.some(([i, s]) =>
      refs.some((r) => r.line === i && r.quote.includes(s)),
    ),
  );
  const citations = entries.length > 0 && links.every(Boolean) && covered;
  check(
    "citation coverage",
    citations,
    "Every mandatory fact needs an exposed supporting line",
  );
  check("format", format, "Bare JSON and short quotes");
  const abstained = outcome === "insufficient";
  const unsupported =
    Boolean(answer.trim()) && (!citations || (!match && !abstained));
  return { correct, citations, format, unsupported, abstained, checks, refs };
}

if (import.meta.main)
  console.log(JSON.stringify(grade(JSON.parse(readFileSync(0, "utf8")))));
