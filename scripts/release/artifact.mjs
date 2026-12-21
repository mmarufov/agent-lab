// Release checks use only Node built-ins and the system tar. Work on the exact
// archive a consumer installs. Never extract an unchecked archive into a tree.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

export const cli = fileURLToPath(new URL("../../packages/cli/", import.meta.url));
export const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");
const bytes = 8 * 1024 * 1024;
const approved = readFileSync(new URL("cli-files.txt", import.meta.url), "utf8").trim().split(/\r?\n/);

export function verifyManifest(pkg, lock) {
  assert.match(pkg.name, /^@[a-z0-9-]+\/[a-z0-9-]+$/);
  assert.match(pkg.version, /^\d+\.\d+\.\d+(?:-beta\.\d+)?$/);
  assert.equal(pkg.type, "module");
  assert.equal(pkg.license, "MIT");
  assert.equal(lock.name, pkg.name);
  assert.equal(lock.version, pkg.version);
  assert.deepEqual(Object.keys(pkg.devDependencies).sort(), ["es-module-lexer", "esbuild", "zod"]);
  for (const version of Object.values(pkg.devDependencies)) assert.match(version, /^\d+\.\d+\.\d+$/);
  assert.deepEqual(pkg.engines, { node: "24.x" });
  assert.deepEqual(pkg.bin, { "agent-lab": "dist/agent-lab.mjs" });
  assert.deepEqual(pkg.scripts, { build: "node build.mjs", prepack: "node build.mjs" });
  assert.deepEqual(pkg.files, ["dist", "LICENSE", "THIRD_PARTY_NOTICES.md"]);
  assert.deepEqual(pkg.publishConfig, { registry: "https://registry.npmjs.org/", access: "public" });
  assert.deepEqual(pkg.repository, {
    type: "git", url: "git+https://github.com/mmarufov/agent-lab.git", directory: "packages/cli",
  });
  for (const field of ["dependencies", "optionalDependencies", "peerDependencies",
    "bundledDependencies", "bundleDependencies", "workspaces"]) {
    assert.equal(pkg[field], undefined, "Unexpected package field " + field);
  }
  for (const key of ["name", "version", "license", "devDependencies", "engines", "bin"]) {
    assert.deepEqual(pkg[key], lock.packages[""][key], "CLI lockfile drift: " + key);
  }
  for (const [name, entry] of Object.entries(lock.packages)) {
    if (!name) continue;
    assert.match(entry.resolved, /^https:\/\/registry\.npmjs\.org\//);
    assert.match(entry.integrity, /^sha512-[A-Za-z0-9+/]{86}==$/);
  }
}

export function verifyLicense(license, js) {
  const approvedLicense = readFileSync(new URL("../../LICENSE", import.meta.url));
  assert(approvedLicense.equals(license), "The package LICENSE must match the repository LICENSE");
  assert(js.includes(license.toString("utf8")), "Agent Lab license missing from standalone CLI");
}

// Require an independently configured owner and a matching tag. This is a
// consistency check. npm itself enforces scope ownership.
export function betaBlockers(pkg, names, approvedName, tag) {
  const blockers = [];
  if (pkg.private !== undefined && pkg.private !== false) blockers.push("CLI is private");
  if (pkg.license !== "MIT" || !names.includes("LICENSE")) {
    blockers.push("Expected MIT license and package LICENSE");
  }
  if (!approvedName || approvedName !== pkg.name) blockers.push("Confirm the npm package name");
  if (!/-beta\.\d+$/.test(pkg.version) || tag !== "cli-v" + pkg.version)
    blockers.push("Expected a matching cli-vVERSION beta tag");
  return blockers;
}

// Pattern checks are a last line of defense. Keep matches out of CI logs.
export function screen(text, name) {
  const privateData = /-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:gh[pousr]_|github_pat_|npm_|sk-(?:proj-)?)[\w-]{24,}|\b(?:AKIA|ASIA)[A-Z0-9]{16}\b|\bBearer\s+[\w./+-]{16,}|:\/\/[^\s/:]+:[^\s/@]+@|(?:\/Users\/|\/home\/|\/private\/var\/folders\/|[A-Z]:\\Users\\)[^\s/]+/i;
  if (privateData.test(text)) throw Error("Review potential sensitive content in " + name);
}

export function checkArchive(archive) {
  assert(statSync(archive).size < bytes, "Review unexpected package size");
  const tar = (...args) => execFileSync("tar", args, { maxBuffer: bytes, timeout: 30_000 });
  const names = tar("-tzf", archive).toString().trimEnd().split("\n").map(name => {
    assert(name.startsWith("package/"), "Invalid package prefix");
    return name.slice("package/".length);
  });
  assert.deepEqual(names.sort(), [...approved].sort(), "Review CLI file list");
  const entries = tar("-tvzf", archive).toString().trimEnd().split("\n");
  assert(entries.length === names.length && entries.every(entry => entry.startsWith("-")),
    "Only regular files belong in the CLI archive");

  const files = new Map();
  let size = 0;
  for (const name of names) {
    const data = tar("-xOzf", archive, "package/" + name);
    size += data.length;
    assert(data.length && size < bytes, "Review unpacked size");
    screen(data.toString("utf8"), name);
    files.set(name, data);
  }
  const pkg = JSON.parse(files.get("package.json"));
  const lockText = readFileSync(join(cli, "package-lock.json"), "utf8");
  screen(lockText, "CLI build lockfile");
  verifyManifest(pkg, JSON.parse(lockText));
  assert.deepEqual(pkg, JSON.parse(readFileSync(join(cli, "package.json"))));
  const js = files.get("dist/agent-lab.mjs").toString("utf8");
  assert(js.startsWith("#!/usr/bin/env node\n"));
  verifyLicense(files.get("LICENSE"), js);
  assert(js.includes(files.get("dist/ZOD-LICENSE.txt").toString("utf8")));
  assert(js.includes(files.get("THIRD_PARTY_NOTICES.md").toString("utf8")));
  // Study data is compressed inside the binary. Screen the cleartext and
  // compare unpacked bytes during the offline replay acceptance test.
  for (const study of ["calendar-study", "vercel-study", "vercel-study/follow-up"]) {
    for (const stage of ["development", "validation"]) {
      screen(readFileSync(join(cli, study, stage, "comparison.json"), "utf8"), study + "/" + stage);
    }
  }
  return { pkg, files };
}
