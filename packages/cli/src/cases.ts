import { isUtf8 } from "node:buffer";
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readSync,
  writeFileSync,
} from "node:fs";
import { basename, join } from "node:path";
import { checkCaseFields, checkForCredentials } from "../../contracts/src/portable";
import { verifyBundle } from "../../runner/src/bundle";
import { checkGroups } from "../../runner/src/limits";
import { hash } from "../../runner/src/trace";
import { invocation } from "./assets";

const target = "agent-lab.cases.json";
const draft = "agent-lab.cases.draft.json";
const sources = ["evals", "examples", "dataset", "traces"].flatMap((base) => [
  base + ".jsonl",
  base + ".json",
]);
const limit = 1024 * 1024;
const idPattern = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/;
type ObjectRow = Record<string, unknown>;
function record(value: unknown): value is ObjectRow {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

// Do not follow a link through a parent or infer additional paths from data.
function pathFor(root: string, path: string, reading = false) {
  const setupEvidence =
    reading &&
    /^\.agent-lab\/(?:setup|setups\/[A-Za-z0-9][A-Za-z0-9_-]{0,79})\/evidence$/.test(
      path,
    );
  if (
    !setupEvidence &&
    !/^[a-zA-Z0-9_][\w.-]*(?:\/[a-zA-Z0-9_][\w.-]*)*$/.test(path)
  )
    throw Error(
      "Choose a non-hidden, project-relative path with no parent traversal or spaces.",
    );
  let dir = root;
  for (const part of path.split("/").slice(0, -1)) {
    dir = join(dir, part);
    if (!lstatSync(dir, { throwIfNoEntry: false })?.isDirectory())
      throw Error("Use existing project directories without symlinks.");
  }
  return join(root, path);
}

function read(path: string) {
  const fd = openSync(
    path,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > limit)
      throw Error("Choose a regular JSON or JSONL file up to 1 MiB.");
    const data = Buffer.alloc(stat.size);
    if (
      readSync(fd, data, 0, stat.size, 0) !== stat.size ||
      fstatSync(fd).size !== stat.size
    )
      throw Error("File changed during import. Retry with a stable copy.");
    if (!isUtf8(data) || data.includes(0))
      throw Error("Use UTF-8 data without NUL bytes.");
    return data.toString("utf8");
  } finally {
    closeSync(fd);
  }
}

function parse(text: string, line?: number): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw Error(
      "Invalid JSON" +
        (line ? " at line " + line : "") +
        ". Check the file format.",
    );
  }
}

function development(row: ObjectRow) {
  for (const item of [row, row.metadata]) {
    if (!record(item)) continue;
    for(const key of Object.keys(item)){
      const canonical=key.replace(/[_ -]/g,"").toLowerCase();
      if(/^(?:is)?(?:hidden|holdout|heldout|final)$/.test(canonical) && item[key])
        throw Error("Cannot import hidden or held-out cases.");
      if(!/^(dataset)?splits?$/.test(canonical)) continue;
      const values = Array.isArray(item[key]) ? item[key] : [item[key]];
      if (
        !values.length ||
        !values.every(
          (v) =>
            typeof v === "string" &&
            /^(dev|development|train|training)$/i.test(v),
        )
      )
        throw Error(
          "Import only development rows. Remove final, held-out and unknown splits first.",
        );
    }
  }
}

function unpack(data: unknown) {
  if (record(data)) {
    development(data);
    const keys = ["cases", "examples", "rows"].filter((k) =>
      Object.hasOwn(data, k),
    );
    if (keys.length === 1 && Array.isArray(data[keys[0]]))
      return { rows: data[keys[0]] as unknown[], settings: data };
    if (keys.length)
      throw Error("Choose one array of cases, examples or rows.");
  }
  return {
    rows: Array.isArray(data) ? data : [data],
    settings: {} as ObjectRow,
  };
}

function fromBundle(path: string) {
  let bundle;
  try {
    bundle = verifyBundle(path);
  } catch {
    throw Error(
      "Invalid comparison directory. Check the original export with agent-lab verify-bundle.",
    );
  }
  const m = bundle.base.manifest;
  if (m.split !== "dev")
    throw Error("Only development bundles may be turned into drafts.");
  const regressions = new Set(bundle.regressions);
  const regressionRows: number[] = [];
  const rows = m.cases.map(({ id, group, source }, index) => {
    if (regressions.has(id)) regressionRows.push(index + 1);
    const text = source.replace(/(^|\n)L\d{4,} /g, "$1");
    // Standalone setup serializes the original string, including its line breaks.
    const input = m.runtime.endsWith(" standalone-esm/1") ? parse(text) : text;
    if (typeof input !== "string") throw Error("Invalid standalone input.");
    return { id, group, input };
  });
  return {
    rows,
    settings: { task: m.task } as ObjectRow,
    sourceHash: read(join(path, "SHA256SUMS")).slice(0, 64),
    comparison: bundle.id,
    regressionRows,
  };
}

function fromFile(path: string) {
  const text = read(path);
  checkForCredentials(text);
  const body = text.replace(/^\uFEFF/, "");
  const data = path.endsWith(".jsonl")
    ? body
        .split("\n")
        .flatMap((line, i) => (line.trim() ? [parse(line, i + 1)] : []))
    : parse(body);
  return {
    ...unpack(data),
    sourceHash: hash(text),
    comparison: null,
    regressionRows: [],
  };
}

// A multi-field input needs a project-specific mapping. Picking one field and
// dropping the others could silently change what the original task required.
function field(value: unknown, keys: string[]) {
  if (record(value)) {
    const fields = Object.keys(value);
    if (fields.length === 1 && keys.includes(fields[0]))
      return value[fields[0]];
  }
  return value;
}

function entry(raw: unknown, index: number) {
  const where = "Row " + (index + 1) + " ";
  if (!record(raw)) throw Error(where + "must be an object with an input.");
  development(raw);
  const inputs = ["input", "inputs", "messages"].filter((k) =>
    Object.hasOwn(raw, k),
  );
  const labels = ["expected", "reference_outputs"].filter((k) =>
    Object.hasOwn(raw, k),
  );
  if (inputs.length !== 1 || labels.length > 1)
    throw Error(
      where +
        "needs one input, inputs or messages field and at most one expected or reference_outputs field.",
    );
  const selected = raw[inputs[0]];
  let input = field(selected, ["text", "query", "question", "input", "prompt"]);
  if (
    inputs[0] === "messages" ||
    (record(selected) && Object.hasOwn(selected, "messages"))
  ) {
    const turns =
      inputs[0] === "messages" ? selected : field(selected, ["messages"]);
    if (
      !Array.isArray(turns) ||
      !record(turns[0]) ||
      turns[0].role !== "user" ||
      ![1, 2].includes(turns.length) ||
      (turns.length === 2 &&
        (!record(turns[1]) || turns[1].role !== "assistant"))
    )
      throw Error(
        where +
          "needs a single user message and optional assistant reply. Map multi-turn inputs explicitly.",
      );
    input = turns[0].content;
  }
  const expected = labels.length
    ? (field(raw[labels[0]], ["output", "answer", "text", "label"]) ?? null)
    : null;
  if (
    typeof input !== "string" ||
    !input.trim() ||
    (expected !== null && (typeof expected !== "string" || !expected.trim()))
  )
    throw Error(
      where +
        "needs a nonempty text input and an optional text reference. Map structured fields explicitly.",
    );
  const id = raw.id === undefined ? "case-" + hash(input).slice(0, 16) : raw.id;
  const group = raw.group === undefined ? id : raw.group;
  if (
    typeof id !== "string" ||
    !idPattern.test(id) ||
    typeof group !== "string" ||
    !idPattern.test(group)
  )
    throw Error(
      where +
        "needs a valid id and group, or omit them to derive stable IDs from inputs.",
    );
  return {
    row: { id, group, split: "dev", input, expected },
    provenance: { row: index + 1, label: expected === null ? null : labels[0] },
  };
}

function dataset(rows: unknown[], settings: ObjectRow) {
  if (rows.length < 1 || rows.length > 1000)
    throw Error("Import 1–1000 development examples.");
  const task =
    settings.task === undefined
      ? "Return the exact expected answer to each input."
      : settings.task;
  const { trials, allowedAnswers, requiredTools } = settings;
  if (typeof task !== "string" || !task.trim())
    throw Error("Supply a nonempty task.");
  if (
    trials !== undefined &&
    (typeof trials !== "number" ||
      !Number.isInteger(trials) ||
      trials < 1 ||
      trials > 100 ||
      trials * rows.length > 10000)
  )
    throw Error(
      "Use 1–100 trials and at most 10,000 total trials per variant.",
    );
  const items = rows.map(entry);
  const cases = items.map((item) => item.row);
  if (
    new Set(cases.map((row) => row.id.toLowerCase())).size !== cases.length ||
    new Set(cases.map((row) => row.input)).size !== cases.length
  )
    throw Error(
      "Duplicate input or case ID. Resolve conflicting references and use trials for repeats.",
    );
  checkGroups(cases);
  if (
    allowedAnswers !== undefined &&
    (!Array.isArray(allowedAnswers) ||
      !allowedAnswers.length ||
      allowedAnswers.length > 1000 ||
      allowedAnswers.some((v) => typeof v !== "string" || !v.trim()) ||
      new Set(allowedAnswers).size !== allowedAnswers.length ||
      cases.some(
        (row) =>
          row.expected !== null && !allowedAnswers.includes(row.expected),
      ))
  )
    throw Error(
      "Supply unique text allowedAnswers including every expected label.",
    );
  if (
    requiredTools !== undefined &&
    (!Array.isArray(requiredTools) ||
      !requiredTools.length ||
      requiredTools.length > 32 ||
      requiredTools.some(
        (v) => typeof v !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(v),
      ) ||
      new Set(requiredTools).size !== requiredTools.length)
  )
    throw Error("Use 1–32 unique tool names in requiredTools.");
  const body =
    JSON.stringify(
      { task, trials, allowedAnswers, requiredTools, cases },
      null,
      2,
    ) + "\n";
  if (Buffer.byteLength(body) > limit)
    throw Error(
      "Generated cases exceed 1 MiB. Split the source into smaller batches.",
    );
  const fields = [
    task,
    ...cases.flatMap((c) => [c.input, c.expected ?? ""]),
    ...(allowedAnswers ?? []),
  ];
  checkCaseFields(fields);
  checkForCredentials(body);
  const provenance = items.map((item) => item.provenance);
  const missing = provenance.filter((item) => item.label === null).length;
  return { body, missing, provenance };
}

export function generateCases(
  options: { input?: string; out?: string; cwd?: string } = {},
) {
  const root = options.cwd ?? process.cwd();
  let input = options.input?.replace(/^\.\//, "");
  if (input === undefined) {
    const found = sources.filter((p) =>
      lstatSync(join(root, p), { throwIfNoEntry: false })?.isFile(),
    );
    if (found.length !== 1) {
      const next = invocation + (found.length ? " cases " + found[0] : " guide cases");
      return {
        result: { status: "discovery", sources: found, searched:sources, next },
        exitCode: 2,
        text:
          (found.length
            ? "Select one source from " + found.join(", ")
            : "Searched evals, examples, dataset and traces in the project root (.json or .jsonl). Supply another development file or exported bundle by path.") +
          "\nNext: " +
          next,
      };
    }
    input = found[0];
  }
  const path = pathFor(root, input, true);
  const file = lstatSync(path, { throwIfNoEntry: false });
  const data = file?.isDirectory()
    ? fromBundle(path)
    : file?.isFile() && /\.jsonl?$/.test(input)
      ? fromFile(path)
      : null;
  if (!data)
    throw Error(
      "Choose an existing regular .json or .jsonl file or a development bundle.",
    );
  const { body, missing, provenance } = dataset(data.rows, data.settings);
  const status = missing ? "draft" : "ready";
  const out = options.out?.replace(/^\.\//, "");
  if (out !== undefined) {
    const output = pathFor(root, out);
    if (!out.endsWith(".json")) throw Error("Use a new .json file for --out.");
    if (missing && basename(out).toLowerCase() === target)
      throw Error(
        "Fill in missing references first. Use --out " +
          draft +
          " for an unscored draft.",
      );
    if (lstatSync(output, { throwIfNoEntry: false }))
      throw Error("Output exists. Choose a new --out path.");
    writeFileSync(output, body, { flag: "wx", mode: 0o600 });
  }
  const existing =
    out !== target &&
    !!lstatSync(join(root, target), { throwIfNoEntry: false });
  const next = !out
    ? invocation + " cases " +
      input +
      " --out " +
      (missing ? draft : existing ? "agent-lab.cases.proposed.json" : target)
    : out === target
      ? invocation + " start --skills"
      : existing
        ? invocation + " cases " + out
        : invocation + " cases " + out + " --out " + target;
  const review =
    (missing
      ? "Unscored draft. Supply independent expected answers for null labels. Model replies are ignored."
      : "Review labels, groups and task before setup. Model replies are ignored.") +
    (existing
      ? " Existing workload preserved. Merge reviewed cases manually before starting a new setup."
      : "");
  return {
    result: {
      status,
      source: input,
      sourceHash: data.sourceHash,
      comparison: data.comparison,
      out: out ?? null,
      cases: data.rows.length,
      missing,
      provenance,
      regressionRows: data.regressionRows,
      review,
      next,
    },
    text: [
      (out ? "Wrote " + out : "Preview only") +
        " • " +
        data.rows.length +
        " development cases • " +
        missing +
        " missing references",
      "Source SHA-256 " + data.sourceHash,
      ...(data.regressionRows.length
        ? [
            "Fewer verified results on source rows " +
              data.regressionRows.join(", ") +
              ". Review these first.",
          ]
        : []),
      review,
      "Next: " + next,
    ].join("\n"),
    exitCode: missing ? 2 : 0,
  };
}
