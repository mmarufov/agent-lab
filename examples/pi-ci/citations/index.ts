// Pi extension for single-file CI triage. Never open a file, infer a quote,
// or send another request. Anchor each exact quote to a unique visible row.
type Block = { type: string; text?: string };
type Message = { role: string; stopReason?: string; content: Block[] };
type Result = {
  toolName: string;
  isError: boolean;
  input: { path?: string; offset?: number; limit?: number };
  content: Block[];
};
type Hooks = {
  on(name: "before_agent_start", hook: () => void): void;
  on(
    name: "tool_result",
    hook: (event: Result, ctx: { cwd: string }) => void,
  ): void;
  on(name: "message_end", hook: (event: { message: Message }) => unknown): void;
};

const label = (n: number) => "L" + String(n).padStart(4, "0");
const keys = (v: unknown, names: string) =>
  v && typeof v === "object" && Object.keys(v).sort().join(" ") === names;

export function anchor(answer: string, log: string) {
  const rows = log.replace(/\n$/, "").split("\n");
  // Pi appends an unnumbered notice to partial or truncated reads.
  if (rows.some((row, i) => !row.startsWith(label(i + 1) + " "))) return answer;
  const json =
    /^```(?:json)?\s*\n([\s\S]+)\n```$/i.exec(answer.trim())?.[1] ?? answer;
  let value;
  try {
    value = JSON.parse(json);
  } catch {
    return answer;
  }
  const entries = value?.evidence;
  if (
    !keys(value, "evidence outcome") ||
    !["failed", "healthy", "insufficient"].includes(value.outcome) ||
    !Array.isArray(entries) ||
    !entries.length ||
    entries.length > 128 ||
    // Detect duplicate fields, including JSON-escaped aliases.
    json.replace(/"(?:[^"\\]|\\.)*"/gs, "").split(":").length !==
      3 + 2 * entries.length
  )
    return answer;
  const targets: string[] = [];
  for (const entry of entries) {
    if (
      !keys(entry, "line quote") ||
      typeof entry.line !== "string" ||
      !/^L\d{4,}$/.test(entry.line) ||
      typeof entry.quote !== "string" ||
      /[\r\n]/.test(entry.quote) ||
      !entry.quote.trim() ||
      [...entry.quote].length < 4 ||
      [...entry.quote].length > 320
    )
      return answer;
    const matches = rows.filter((row) =>
      row.slice(row.indexOf(" ") + 1).includes(entry.quote),
    );
    targets.push(
      matches.length === 1 ? matches[0].split(" ", 1)[0] : entry.line,
    );
  }
  // Consume whole JSON strings so a quoted diagnostic can never be edited.
  // Leave escaped field names, fences, whitespace and key ordering intact.
  let count = 0;
  const result = answer.replace(
    /("line"\s*:\s*")(L\d{4,})"|"(?:[^"\\]|\\.)*"/gs,
    (token, prefix, line) => {
      if (!prefix) return token;
      const i = count++;
      return line === entries[i]?.line ? prefix + targets[i] + '"' : token;
    },
  );
  return count === entries.length ? result : answer;
}

export default function install(pi: Hooks) {
  let log = "";
  pi.on("before_agent_start", () => {
    log = "";
  });
  pi.on("tool_result", ({ toolName, isError, input, content }, ctx) => {
    if (
      toolName === "read" &&
      !isError &&
      ["ci.log", "./ci.log", ctx.cwd + "/ci.log"].includes(input.path ?? "") &&
      [0, 1].includes(input.offset ?? 1) &&
      (input.limit === undefined ||
        (Number.isInteger(input.limit) && input.limit > 0)) &&
      content.length === 1 &&
      content[0].type === "text"
    ) {
      const text = content[0].text ?? "";
      if (text.startsWith("L0001 ") && !text.includes("\n\n[")) log = text;
    }
  });
  pi.on("message_end", ({ message }) => {
    if (
      !log ||
      message.role !== "assistant" ||
      message.stopReason !== "stop" ||
      message.content.some((c) => c.type !== "text" && c.type !== "thinking")
    )
      return;
    const texts = message.content.filter((c) => c.type === "text");
    if (texts.length !== 1 || !texts[0].text) return;
    const text = anchor(texts[0].text, log);
    if (text !== texts[0].text) {
      const content = message.content.map((c) =>
        c === texts[0] ? { ...c, text } : c,
      );
      return { message: { ...message, content } };
    }
  });
}
