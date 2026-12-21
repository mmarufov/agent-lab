// Prepare new, explicitly labeled development scenarios. The original study
// loader and its receipts stay separate. No policy is imported by this host.
import { isUtf8 } from "node:buffer";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

const digest = (text) => createHash("sha256").update(text).digest("hex");

function requireValid(ok, reason) {
  if (!ok) throw Error(reason);
}

function checkedText(value) {
  requireValid(
    !/-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:gh[pousr]_|github_pat_|sk-[a-zA-Z0-9_-]{12}|bearer\s+[\w./-]{12,})/i.test(
      value,
    ),
    "Remove credentials before using the calendar experiment.",
  );
  return value;
}

export function readLocal(root, file, extension, maxBytes) {
  const parts = file.replace(/^\.\//, "").split("/");
  requireValid(
    file.endsWith(extension) &&
      parts.every((part) => /^[\w-][\w.-]*$/.test(part)),
    "Choose a project-relative " +
      extension +
      " file without hidden components or spaces.",
  );
  let folder = root;
  for (const part of parts.slice(0, -1)) {
    folder = join(folder, part);
    requireValid(
      lstatSync(folder, { throwIfNoEntry: false })?.isDirectory(),
      "Use existing directories without symlinks.",
    );
  }
  const path = join(folder, parts.at(-1));
  requireValid(
    lstatSync(path, { throwIfNoEntry: false })?.isFile(),
    "Expected an existing regular " + extension + " file.",
  );
  const fd = openSync(
    path,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const info = fstatSync(fd);
    requireValid(
      info.isFile() && info.size > 0 && info.size <= maxBytes,
      "Choose a nonempty " + extension + " file up to " + maxBytes + " bytes.",
    );
    const data = Buffer.alloc(info.size);
    requireValid(
      readSync(fd, data, 0, info.size, 0) === info.size &&
        fstatSync(fd).size === info.size &&
        isUtf8(data) &&
        !data.includes(0),
      "Use a stable UTF-8 file without NUL bytes.",
    );
    return checkedText(data.toString("utf8"));
  } finally {
    closeSync(fd);
  }
}

function shape(value, keys, kind) {
  requireValid(
    value &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      Object.keys(value).every((k) => keys.includes(k)),
    "Invalid " + kind + ". Allowed fields are " + keys.join(", ") + ".",
  );
}

function identifier(id) {
  requireValid(
    typeof id === "string" && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/.test(id),
    "Use IDs and groups of 1–80 letters, digits, underscores or hyphens, starting with a letter or digit.",
  );
  return id;
}

function text(value, key) {
  requireValid(
    typeof value === "string" &&
      value.trim() &&
      !/[\u0000-\u001f\u007f]/.test(value) &&
      value.isWellFormed(),
    "Use nonempty single-line text for " + key + ".",
  );
  return checkedText(value);
}

function instant(value) {
  requireValid(
    typeof value === "string" &&
      /^[1-9]\d{3}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(value) &&
      Number.isFinite(Date.parse(value)) &&
      new Date(value).toISOString() === value.replace("Z", ".000Z"),
    "Use real UTC dates like 2027-02-09T15:00:00Z.",
  );
  return value;
}

function event(data) {
  shape(
    data,
    ["id", "title", "start", "end", "location", "description"],
    "event",
  );
  const { id, title, start, end, location, description } = data;
  const result = {
    id: identifier(id),
    title: text(title, "title"),
    start: instant(start),
    end: instant(end),
  };
  requireValid(start < end, "Each event must end after it starts.");
  if (location !== undefined) result.location = text(location, "location");
  if (description !== undefined)
    result.description = text(description, "description");
  return result;
}

function separate(events) {
  const sorted = events.toSorted(
    (a, b) => Date.parse(a.start) - Date.parse(b.start),
  );
  requireValid(
    sorted.every((e, i) => i === 0 || sorted[i - 1].end <= e.start),
    "Original and expected calendars must each be free of overlaps.",
  );
}

function compile(item) {
  shape(
    item,
    ["id", "group", "request", "timezone", "events", "decision", "move"],
    "development scenario",
  );
  const { request, timezone, events, decision, move } = item;
  const id = identifier(item.id);
  const group = item.group === undefined ? id : identifier(item.group);
  text(request, "request");
  const validZone =
    typeof timezone === "string" &&
    /^(?:UTC|[A-Za-z_]+(?:\/[A-Za-z0-9_+-]+)+)$/.test(timezone);
  try {
    if (!validZone) throw Error();
    new Intl.DateTimeFormat("en", { timeZone: timezone });
  } catch {
    throw Error("Choose UTC or a named timezone such as America/New_York.");
  }
  requireValid(
    Array.isArray(events) && events.length >= 1 && events.length <= 32,
    "Use 1–32 events.",
  );
  const initial = events
    .map(event)
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  requireValid(
    new Set(initial.map((e) => e.id.toLowerCase())).size === initial.length,
    "Use distinct event IDs.",
  );
  separate(initial);
  requireValid(
    ["MOVED", "CONFLICT", "AMBIGUOUS", "APPROVAL"].includes(decision),
    "Supply the reviewed decision MOVED, CONFLICT, AMBIGUOUS or APPROVAL.",
  );
  let expected = initial;
  if (decision === "MOVED") {
    shape(move, ["id", "start"], "move");
    const target = initial.find((e) => e.id === move.id);
    requireValid(
      target && target.start !== move.start,
      "Move one existing event to a different time.",
    );
    const start = instant(move.start);
    const timestamp =
      Date.parse(start) + (Date.parse(target.end) - Date.parse(target.start));
    const end = instant(
      new Date(timestamp).toISOString().replace(".000Z", "Z"),
    );
    expected = initial.map((e) =>
      e === target ? { ...target, start, end } : e,
    );
    separate(expected);
  } else {
    requireValid(move === undefined, "Omit move for no-write decisions.");
  }
  const source = [{ request, timezone }, ...initial]
    .map(
      (v, i) =>
        "L" + String(i + 1).padStart(4, "0") + " " + JSON.stringify(v) + "\n",
    )
    .join("");
  requireValid(
    Buffer.byteLength(source) <= 8192,
    "Keep each scenario within 8192 bytes of numbered JSON.",
  );
  return {
    id,
    group,
    source,
    labels: JSON.stringify({ expected, decision }) + "\n",
  };
}

export function compileScenarios(raw) {
  let items;
  try {
    items = JSON.parse(raw.replace(/^\uFEFF/, ""));
  } catch {
    throw Error("Use valid JSON in --scenarios.");
  }
  requireValid(
    Array.isArray(items) && items.length >= 1 && items.length <= 100,
    "Supply a JSON array of 1–100 reviewed development scenarios.",
  );
  const rows = items.map((item, index) => {
    try {
      return compile(item);
    } catch (err) {
      throw Error("Scenario " + (index + 1) + ". " + err.message);
    }
  });
  requireValid(
    new Set(rows.map((row) => row.id.toLowerCase())).size === rows.length &&
      new Set(rows.map((row) => row.source)).size === rows.length,
    "Duplicate scenario ID or request with identical calendar.",
  );
  return rows;
}

function readPolicy(cwd, file, flag) {
  const code = readLocal(cwd, file, ".mjs", 65536);
  const check = spawnSync(
    process.execPath,
    ["--check", "--input-type=module"],
    {
      input: code,
      encoding: "utf8",
      env: {},
      timeout: 5000,
    },
  );
  requireValid(
    code.trim() && check.status === 0,
    "Use a nonempty ES module with valid syntax for " + flag + ".",
  );
  return code;
}

/** @param {{base?: string, policy?: string, scenarios?: string, conflicts?: boolean}} options */
export function readCustomization(
  { base, policy, scenarios, conflicts },
  cwd = process.cwd(),
) {
  requireValid(
    base === undefined || policy !== undefined,
    "--base requires --policy.",
  );
  requireValid(
    policy === undefined || !conflicts,
    "Choose either --policy or --conflicts.",
  );
  /** @type {{
   *   rows?: ReturnType<typeof compileScenarios>, sourceHash?: string,
   *   baseCode?: string, baseFile?: string, code?: string, policyFile?: string
   * }} */
  const result = {};
  if (scenarios !== undefined) {
    const raw = readLocal(cwd, scenarios, ".json", 1024 * 1024);
    result.rows = compileScenarios(raw);
    result.sourceHash = digest(raw);
  }
  if (base !== undefined) {
    result.baseCode = readPolicy(cwd, base, "--base");
    result.baseFile = base;
  }
  if (policy !== undefined) {
    result.code = readPolicy(cwd, policy, "--policy");
    result.policyFile = policy;
  }
  return result;
}

// Use only a config produced by config.mjs and a newly created run directory.
/** @param {ReturnType<typeof readCustomization>} custom */
export function customize(root, config, custom) {
  const { baseCode, code, rows, sourceHash } = custom;
  if (!code && !rows) return config;
  requireValid(
    !config.lock && config.cases.every((c) => c.split === "dev"),
    "Use a fresh development configuration.",
  );
  const dir = join(root, "custom");
  mkdirSync(dir, { mode: 0o700 });
  const save = (name, bytes) => {
    const file = join(dir, name);
    writeFileSync(file, bytes, { mode: 0o600, flag: "wx" });
    return file;
  };
  const base = baseCode ? save("base.mjs", baseCode) : config.base;
  const candidate = code ? save("policy.mjs", code) : config.candidate;
  const cases = rows
    ? rows.map(({ id, group, source, labels }, i) => ({
        id,
        group,
        split: "dev",
        source: save("input-" + (i + 1) + ".txt", source),
        labels: save("label-" + (i + 1) + ".json", labels),
      }))
    : config.cases;
  save(
    "receipt.json",
    JSON.stringify(
      {
        sourceHash,
        baseFile: custom.baseFile,
        baseHash: baseCode && digest(baseCode),
        policyFile: custom.policyFile,
        policyHash: code && digest(code),
        cases: rows?.map(({ id, group, source, labels }) => ({
          id,
          group,
          sourceHash: digest(source),
          labelsHash: digest(labels),
        })),
      },
      null,
      2,
    ) + "\n",
  );
  return {
    ...config,
    base,
    candidate,
    cases,
    hypothesis:
      "The candidate policy improves exact scheduling on development requests without new incorrect writes or lost successes.",
  };
}
