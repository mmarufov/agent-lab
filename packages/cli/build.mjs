import { build } from "esbuild";
import { gzipSync } from "node:zlib";
import { z } from "zod";
import { chmodSync, copyFileSync, cpSync, readFileSync, rmSync, writeFileSync, mkdirSync, readdirSync } from "node:fs";

if (!process.versions.node.startsWith("24.")) {
  throw new Error("Building Agent Lab requires Node 24.");
}

const skill = "../../.agents/skills/agent-lab/SKILL.md";
if (!readFileSync(skill).equals(readFileSync("../../.claude/skills/agent-lab/SKILL.md"))) {
  throw new Error("Codex and Claude Code skills must match");
}
rmSync("dist", { recursive: true, force: true });
for (const file of JSON.parse(readFileSync("src/files.json", "utf8"))) {
  cpSync("../../examples/process/" + file, "dist/process/" + file);
}
for (const file of JSON.parse(readFileSync("src/effects.json", "utf8"))) {
  cpSync("../../examples/effects/" + file, "dist/effects/" + file);
}
for (const name of ["comparison.json", "SHA256SUMS"]) cpSync("demo/" + name, "dist/demo/" + name);
// A CLI-only install has no dependencies at the workspace root. Compile the
// shared schemas here so their Zod import resolves from the CLI package.
await build({
  entryPoints: ["../contracts/src/experiment.ts"],
  platform: "node",
  target: "node24",
  format: "esm",
  bundle: true,
  packages: "external",
  outfile: "dist/contracts.mjs",
});
const {
  cliEnvelopeSchema, comparisonSchema, configSchema, runSchema, gradeSchema,
} = await import("./dist/contracts.mjs");
rmSync("dist/contracts.mjs");
mkdirSync("dist/schema");
const schemas = { config: configSchema, grade: gradeSchema, run: runSchema, comparison: comparisonSchema, envelope: cliEnvelopeSchema };
for (const [name, schema] of Object.entries(schemas)) {
  const json = z.toJSONSchema(schema, { io: name === "config" ? "input" : "output", reused: "ref" });
  writeFileSync("dist/schema/" + name + ".json", JSON.stringify(json, null, 2) + "\n");
}
copyFileSync(skill, "dist/SKILL.md");
copyFileSync("node_modules/zod/LICENSE", "dist/ZOD-LICENSE.txt");
const topics = JSON.parse(readFileSync("src/topics.json", "utf8"));
const guide = topics
  .map(page => readFileSync("../../docs/experiments/" + page + ".md", "utf8")).join("\n");
writeFileSync("dist/guide.md", guide);
// The same file must work as an npm bin and when copied alone. Embed
// only the explicit public examples, guide and recipe. The package also
// ships these as plain files for developers who prefer to inspect them.
const assets = ["SKILL.md", "demo/comparison.json", "demo/SHA256SUMS",
  ...JSON.parse(readFileSync("src/effects.json", "utf8")).map(file => "effects/" + file),
  ...JSON.parse(readFileSync("src/files.json", "utf8")).map(file => "process/" + file)];
const embedded = Object.fromEntries(assets.map(file => [file, readFileSync("dist/" + file, "utf8")]));
for (const study of ["calendar-study", "vercel-study", "vercel-study/follow-up"]) {
  if (!study.includes("/")) embedded[study + "/README.md"] = readFileSync(study + "/README.md", "utf8");
  for (const stage of ["development", "validation"]) {
    const key = study + "/" + stage;
    const bytes = gzipSync(readFileSync(key + "/comparison.json"), { level: 9 });
    // RFC 1952 OS=255. Do not encode the build machine's OS into the executable.
    bytes[9] = 255;
    embedded[key] = bytes.toString("base64");
    embedded[key + ".sha256"] = readFileSync(key + "/SHA256SUMS", "utf8");
  }
}
for (const topic of topics) embedded[topic+"-guide.md"]=readFileSync("../../docs/experiments/"+topic+".md","utf8");
for (const name of JSON.parse(readFileSync("src/openclaw.json", "utf8"))) {
  embedded["openclaw/" + name] = readFileSync("../../examples/openclaw/" + name, "utf8");
}
const license = readFileSync("LICENSE", "utf8");
const zodLicense = readFileSync("dist/ZOD-LICENSE.txt", "utf8");
const notices = readFileSync("THIRD_PARTY_NOTICES.md", "utf8");
if (!notices.includes(readFileSync("node_modules/es-module-lexer/LICENSE", "utf8").trim()))
  throw Error("Update third-party notices before bundling the JavaScript module lexer.");
const banner = `#!/usr/bin/env node
/*! ${license.replaceAll("*/", "* /")}
${notices.replaceAll("*/", "* /")}
Zod
${zodLicense.replaceAll("*/", "* /")}*/`;
await build({
  entryPoints: ["src/bin.ts"],
  bundle: true,
  platform: "node",
  target: "node24",
  format: "esm",
  // Use one copy of Zod for every workspace and stable paths under npm and pnpm.
  alias: { zod: "./node_modules/zod" },
  preserveSymlinks: true,
  define: { __AGENT_LAB_ASSETS__: JSON.stringify(embedded) },
  banner: { js: banner },
  outfile: "dist/agent-lab.mjs",
});
// npm pack preserves permission bits. Normalize only the public package
// staging tree so private operator umasks do not change the tarball.
for (const entry of readdirSync("dist", { recursive: true, withFileTypes: true })) {
  if (entry.isFile()) {
    chmodSync(entry.parentPath + "/" + entry.name, entry.name === "agent-lab.mjs" ? 0o755 : 0o644);
  }
}
