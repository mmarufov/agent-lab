import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { verifyManifest, verifyLicense, screen, betaBlockers, cli } from "./artifact.mjs";

const pkg = JSON.parse(readFileSync(join(cli, "package.json")));
const lock = JSON.parse(readFileSync(join(cli, "package-lock.json")));

test("the CLI and its lockfile agree, with no runtime dependencies or install hooks", () => {
  verifyManifest(pkg, lock);
  for (const override of [
    { dependencies: { server: "1.0.0" } },
    { scripts: { ...pkg.scripts, postinstall: "echo unexpected" } },
    { publishConfig: { registry: "https://example.org" } },
    { files: ["dist", "THIRD_PARTY_NOTICES.md"] },
    { version: "999.0.0" },
  ]) {
    assert.throws(() => verifyManifest({ ...pkg, ...override }, lock));
  }
});

test("MIT is required even when the manifest and lockfile agree on a different license", () => {
  const changed = structuredClone(lock);
  changed.packages[""].license = "ISC";
  assert.throws(() => verifyManifest(pkg, changed), /CLI lockfile drift: license/);
  assert.throws(() => verifyManifest({ ...pkg, license: "ISC" }, changed));
});

test("the package and standalone file must both carry Agent Lab's complete license", () => {
  const license = readFileSync(join(cli, "LICENSE"));
  const standalone = "#!/usr/bin/env node\n/*! " + license + "*/";
  verifyLicense(license, standalone);
  assert.throws(() => verifyLicense(license.subarray(0, 100), standalone), /package LICENSE/);
  assert.throws(() => verifyLicense(license, "/*! MIT License */"), /standalone/);
});

test("approval requires the exact npm name and beta tag, public metadata and a license file", () => {
  const ready = { ...pkg, private: false, version: "1.2.3-beta.1", license: "MIT" };
  const tag = "cli-v" + ready.version;
  const check = (overrides = {}, files = ["LICENSE"], name = ready.name, ref = tag) =>
    betaBlockers({ ...ready, ...overrides }, files, name, ref);
  assert.deepEqual(check(), []);
  for (const blockers of [
    check({ private: true }), check({ license: "UNLICENSED" }), check({ license: "ISC" }), check({}, []),
    check({}, ["LICENSE"], ""), check({}, ["LICENSE"], "@other/cli"),
    check({}, ["LICENSE"], ready.name, "cli-v1.2.3-beta.2"),
    check({ version: "1.2.3" }, ["LICENSE"], ready.name, "cli-v1.2.3"),
  ]) assert.ok(blockers.length);
});

test("potential private build inputs are blocked without logging their contents", () => {
  for (const sample of ["/Users/example/local", "ghp_" + "x".repeat(40), "Bearer " + "a".repeat(24)]) {
    assert.throws(() => screen(sample, "demo"), { message: "Review potential sensitive content in demo" });
  }
  screen("Sample generated at https://example.org", "demo");
});
