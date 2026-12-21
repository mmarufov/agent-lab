// Prepare a private local candidate by default. --beta adds mandatory checks
// for the protected CI job. Neither path contacts the npm publishing service.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { betaBlockers, checkArchive, cli, sha256 } from "./artifact.mjs";

const [target, mode] = process.argv.slice(2);
assert(target && (process.argv.length === 3 || (process.argv.length === 4 && mode === "--beta")),
  "Usage: node scripts/release/prepare.mjs NEW_DIRECTORY [--beta]");
assert.equal(process.versions.node.split(".")[0], "24", "Use Node 24");
const out = resolve(target);
mkdirSync(out, { mode: 0o700 });
const packages = JSON.parse(execFileSync("npm", ["pack", "--json", "--pack-destination", out],
  { cwd: cli, stdio: ["ignore", "pipe", "inherit"], timeout: 120000 }));
const [packed] = Object.values(packages);
assert.equal(Object.keys(packages).length, 1);
assert.match(packed.filename, /^[a-z0-9.-]+\.tgz$/);
const archive = join(out, "agent-lab.tgz");
renameSync(join(out, packed.filename), archive);
const { pkg, files } = checkArchive(archive);
const blockers = betaBlockers(pkg, [...files.keys()], process.env.CLI_NPM_PACKAGE, process.env.GITHUB_REF_NAME);
if (mode === "--beta" && blockers.length) throw Error(blockers.join(". "));

const sums = [sha256(readFileSync(archive)) + "  agent-lab.tgz"];
for (const name of ["dist/agent-lab.mjs", "dist/ZOD-LICENSE.txt", "README.md", "THIRD_PARTY_NOTICES.md", "LICENSE"]) {
  const data = files.get(name);
  assert(data.equals(readFileSync(join(cli, name))), "Build and tarball differ for " + name);
  const basename = name.replace(/^dist\//, "");
  writeFileSync(join(out, basename), data, { flag: "wx" });
  sums.push(sha256(data) + "  " + basename);
}
writeFileSync(join(out, "SHA256SUMS"), sums.join("\n") + "\n", { flag: "wx" });
console.log(JSON.stringify({ name: pkg.name, version: pkg.version, files: files.size,
  sha256: sums[0].split(" ")[0], directory: out, betaBlockers: blockers }, null, 2));
