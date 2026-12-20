// Pi extension for numbered CI logs. No filesystem reads or extra model calls.
type ReadEvent = {
  toolName: string;
  isError: boolean;
  input: { path?: string; offset?: number; limit?: number };
  content: { type: string; text?: string }[];
};

const signal = /\b(?:error\w*|fail(?:ed|ure|ures)?|fatal|panic|traceback|\w+Exception|\w+Error|timeout|passed|success(?:ful(?:ly)?)?|succeeded|completed|exit code|post[- ]job cleanup|teardown|cleaning up)\b|##\[(?:end)?group\]|^L\d+ STEP\b/i;

export default function install(pi: { on(name: "tool_result", hook: (event: ReadEvent) => unknown): void }) {
  pi.on("tool_result", ({ toolName, isError, input, content }) => {
    if (toolName !== "read" || isError || !/(^|\/)ci\.log$/.test(input.path ?? "")) return;
    if ((input.offset ?? 0) > 0 || content.length !== 1 || content[0].type !== "text") return;
    const text = content[0].text;
    if (!text || text.length < 4096) return;
    const lines = text.replace(/\n$/, "").split("\n");
    const id = (i: number) => "L" + String(i + 1).padStart(4, "0");
    if (lines.length < 40 || lines.some((line, i) => !line.startsWith(id(i) + " "))) return;

    const keep = new Set<number>();
    lines.forEach((line, i) => {
      if (signal.test(line)) for (let j = i - 3; j <= i + 3; j++) keep.add(j);
    });
    if (!keep.size) return;
    const result = ["[CI excerpts. Use read with offset and limit for original lines.]"];
    for (let i = 0; i < lines.length; i++) {
      if (i < 3 || i >= lines.length - 5 || keep.has(i)) result.push(lines[i]);
      else {
        const start = i;
        while (i + 1 < lines.length - 5 && !keep.has(i + 1)) i++;
        result.push("[omitted " + id(start) + "–" + id(i) + "]");
      }
    }
    const compact = result.join("\n");
    if (compact.length < text.length) return { content: [{ type: "text", text: compact }] };
  });
}
