// Retrieval audit only. Execute the read hook in a guest with no label access.
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { resolve } from "node:path";
import { execute } from "../../packages/runner/src/sandbox.ts";

const [data, path] = process.argv.slice(2);
if (!data || !path)
  throw Error(
    "Usage: node --import tsx examples/pi-ci/coverage.mts DATA_DIR EXTENSION",
  );
if (process.platform !== "darwin")
  throw Error("Pi extension audit requires macOS.");
const read = (name: string) => readFileSync(resolve(data, name), "utf8");
const code = readFileSync(path);
const guest = `
import install from "./index.ts";
import {readFileSync} from "node:fs";
const text=readFileSync(0,"utf8");
let hook;
install({on(name, fn){if (name==="tool_result") hook=fn;}});
const event={toolName:"read",input:{path:"ci.log"},isError:false,content:[{text,type:"text"}]};
process.stdout.write((await hook(event))?.content[0].text ?? text);
`;
for (const c of JSON.parse(read("dev.json"))) {
  if (c.split !== "dev") throw Error("Development only");
  const text = read(c.source);
  const raw = mkdtempSync(resolve(data, "coverage-"));
  const cwd = resolve(raw, "guest"),
    home = resolve(raw, "home"),
    entry = resolve(cwd, "probe.mjs");
  try {
    mkdirSync(cwd);
    mkdirSync(home);
    writeFileSync(resolve(cwd, "index.ts"), code);
    writeFileSync(entry, guest);
    const result = await execute(
      { entry, home, cwd, stdin: text },
      5000,
      new AbortController().signal,
      raw,
    );
    const source = text.split("\n");
    const returned = new Set(result.split("\n"));
    const facts: { name: string; any: [number, string][] }[] = JSON.parse(
      read(c.labels),
    ).facts;
    const missing = facts
      .filter((f) => !f.any.some(([i]) => returned.has(source[i - 1])))
      .map((f) => f.name);
    console.log(
      JSON.stringify({
        id: c.id,
        original: Buffer.byteLength(text),
        returned: Buffer.byteLength(result),
        missing,
      }),
    );
    if (missing.length) process.exitCode = 1;
  } finally {
    rmSync(raw, { recursive: true, force: true });
  }
}
