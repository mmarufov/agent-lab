// Run consumer checks on a supplied release tarball or a fresh local pack.
// No product source, workspace runtime or registry access inside the consumer.
import { verifyOrder } from "./order-consumer.mjs";
import { verifySetup } from "./setup-consumer.mjs";
import { verifyCollection } from "./collection-consumer.mjs";
import { verifyRecovery } from "./recovery-consumer.mjs";
import { checkArchive, sha256 } from "../../scripts/release/artifact.mjs";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmdirSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const scratch =
  process.env.RUNNER_TEMP ||
  (existsSync("../.context/tmp") ? resolve("../.context/tmp") : tmpdir());
const root = mkdtempSync(join(scratch, "lab-pack-"));
const packageDir = resolve("packages/cli");
const env = {
  PATH: process.env.PATH,
  HOME: root,
  TMPDIR: root,
  LANG: "en_US.UTF-8",
  NO_COLOR: "1",
};
let cwd = root;
function exec(bin, args, expected = 0, directory = cwd) {
  const p = spawnSync(bin, args, {
    cwd: directory,
    env,
    encoding: "utf8",
    timeout: 120000,
    maxBuffer: 8 * 1024 * 1024,
  });
  assert.ifError(p.error);
  assert.equal(
    p.status,
    expected,
    [bin, ...args, p.stderr, p.stdout].join(" "),
  );
  return p;
}
console.log("Clean project", root);
const supplied = process.argv[2];
const archive = join(root, "agent-lab.tgz");
if (supplied) {
  copyFileSync(resolve(supplied), archive);
} else {
  const packages = JSON.parse(
    exec("npm", ["pack", "--json", "--pack-destination", root], 0, packageDir).stdout,
  );
  // npm 12 keys output by package name. Older versions return an array.
  const [packed] = Object.values(packages);
  copyFileSync(join(root, packed.filename), archive);
}
const { pkg, files } = checkArchive(archive);
const integrity = sha256(readFileSync(archive));
writeFileSync(
  join(root, "package.json"),
  '{"name":"external-project","private":true}\n',
);
exec("npm", [
  "install",
  "--offline",
  "--ignore-scripts",
  "--no-audit",
  "--no-fund",
  "./agent-lab.tgz",
]);
const bin = join(root, "node_modules/.bin/agent-lab");
assert.ok(readFileSync(bin).equals(files.get("dist/agent-lab.mjs")));
assert.equal(exec(bin, ["--version"]).stdout.trim(), pkg.version);
// Unsupported runtimes must fail before any project mutation. Simulate the
// reported version here so the suite still needs only Node 24.
const wrongRuntime = "Object.defineProperty(process.versions, 'node', {value:'25.0.0'})";
const wrongNode = exec(process.execPath, [
  "--import", "data:text/javascript," + encodeURIComponent(wrongRuntime),
  bin, "init", "unsupported-entry",
], 2);
assert.match(wrongNode.stderr, /Node 24/);
assert.ok(!existsSync(join(root, "unsupported-entry")));
// Move just the executable outside the install. No companion files, model,
// credentials or package resolution are required for this path.
const portableRoot = mkdtempSync(join(scratch, "lab-single-file-"));
const portable = join(portableRoot, "agent-lab.mjs");
copyFileSync(bin, portable);
await verifyOrder(portable, scratch);
await verifyRecovery(portable, scratch);
await verifyCollection(portable, scratch);
verifySetup(portable, scratch);
const alone = (...args) => exec(process.execPath, [portable, ...args], 0, portableRoot).stdout;
assert.match(alone("guide"), /Ollama/);
assert.match(alone("guide","beta"), /gate --release/);
assert.match(alone("guide","repair-tutorial"),/verify-fix repaired/);
assert.match(alone("guide","fixes"),/--plan --config/);
assert.match(alone("guide","openclaw"),/--scenarios/);
exec(process.execPath,[portable,"guide","../private"],2,portableRoot);
const install = (...flags) => JSON.parse(alone("install", ...flags, "--json")).result;
const preview = install("--preview");
assert.equal(preview.preview, true);
assert.equal(preview.files.filter(f => f.action === "create").length, 4);
assert.deepEqual(readdirSync(portableRoot), ["agent-lab.mjs"]);
// Inspect each study outside the checkout, including the non-zero release
// verdict. Local improvements alone must never turn the release check green.
{
  const demo = ["demo", "--framework", "vercel-ai"];
  const study = JSON.parse(alone(...demo, "--out", "sdk.html", "--bundle", "sdk-study", "--json")).result;
  assert.equal(study.recorded, true);
  assert.equal(study.framework, "vercel-ai");
  assert.deepEqual(study.studies.map(s => [
    s.key, s.usage.quality.base, s.usage.quality.candidate, s.usage.quality.losses,
    s.usage.base.total.totalTokens, s.usage.candidate.total.totalTokens,
    s.falseBlocks, s.falseClearances, s.selection, s.release,
  ]), [
    ["efficiency", 12, 12, 0, 22520, 10890, 4, 0, "promote", "fail"],
    ["reliability", 11, 22, 0, 16195, 15294, 0, 0, "promote", "fail"],
  ]);
  assert.match(readFileSync(join(portableRoot, "sdk.html"), "utf8"), /3329/);
  assert.deepEqual(readFileSync(join(portableRoot, "sdk-study/README.md")),
    readFileSync(join(packageDir, "vercel-study/README.md")));
  for (const { key, usage, validation } of study.studies) {
    const source = join(packageDir, "vercel-study", key === "efficiency" ? "" : "follow-up");
    for (const split of ["development", "validation"]) {
      for (const file of ["comparison.json", "SHA256SUMS"]) {
        assert.deepEqual(readFileSync(join(portableRoot, "sdk-study", key, split, file)),
          readFileSync(join(source, split, file)));
      }
    }
    const path = join("sdk-study", key, "validation");
    const receipt = JSON.parse(alone("usage", path, "--json")).result;
    assert.equal(receipt.id, validation);
    assert.equal(receipt.trials.length, usage.expected);
    assert.deepEqual(receipt.base, usage.base);
    assert.deepEqual(receipt.candidate, usage.candidate);
    assert.equal(receipt.trials.reduce((sum, trial) => sum + trial.delta, 0), usage.delta);
    assert.equal(JSON.parse(alone("verify-bundle", path, "--json")).result.comparison.id, validation);
    const blocked = exec(process.execPath, [portable, "gate", path, "--release", "--require",
      "tool:checks", "--require", "answer"], 1, portableRoot);
    assert.match(blocked.stdout, /FAIL .* release/);
  }
  for (const args of [
    [...demo, "--out", "sdk.html", "--bundle", "unused"],
    [...demo, "--bundle", "sdk-study", "--out", "unused"],
    [...demo, "--out", "unused", "--bundle", "./unused"],
    [...demo, "--framework", "openclaw", "--out", "unused"],
    ["usage", "sdk-study/efficiency/validation", "--out", "unused"],
  ]) exec(process.execPath, [portable, ...args], 2, portableRoot);
  assert.ok(!existsSync(join(portableRoot, "unused")));
}
// The real OpenClaw example must replay entirely from the portable file.
const study = ["demo", "--framework", "openclaw", "--bundle", "calendar-replay", "--out", "repair.html"];
const replay = JSON.parse(alone(...study,"--json")).result;
assert.equal(replay.recorded,true);
assert.equal(replay.repair.development.expected,64);
assert.equal(replay.repair.validation.expected,48);
assert.deepEqual(replay.repair.targetPasses,{baseline:0,candidate:2,trials:2});
assert.equal(replay.repair.development.failures.unchanged,6);
assert.equal(replay.repair.needsDecision,false);
assert.match(replay.credit,/CC BY-SA 4.0/);
const shared = JSON.parse(alone("share", "calendar-replay/development", "--out", "aggregate.json", "--json")).result;
assert.equal(shared.expected, 64);
assert.equal(shared.fixed, 2);
assert.equal(shared.lost, 0);
assert.deepEqual(JSON.parse(readFileSync(join(portableRoot, "aggregate.json"))), shared);
assert.doesNotMatch(JSON.stringify(shared), /confirm-15|calendar-replay/);
assert.match(readFileSync(join(portableRoot,"repair.html"),"utf8"),/Recorded example/i);
assert.match(readFileSync(join(portableRoot,"repair.html"),"utf8"),/legitimate corrections/);
assert.match(readFileSync(join(portableRoot,"calendar-replay/README.md"),"utf8"),/SMCalFlow/);
for (const name of ["development","validation"]) {
  for (const file of ["comparison.json","SHA256SUMS"]) {
    assert.deepEqual(readFileSync(join(portableRoot,"calendar-replay",name,file)),
      readFileSync(join(packageDir,"calendar-study",name,file)));
  }
}
const proof = ["verify-fix","calendar-replay/development","--validation","calendar-replay/validation",
  "--case","confirm-15","--require","calendar","--require","authorized","--require","history","--require","decision","--out","proof.html","--json"];
const checkedProof = JSON.parse(exec(process.execPath,[portable,...proof],
  replay.repair.status==="pass"?0:replay.repair.status==="fail"?1:2,portableRoot).stdout).result;
assert.deepEqual(checkedProof.development,replay.repair.development);
assert.deepEqual(checkedProof.validation,replay.repair.validation);
assert.match(readFileSync(join(portableRoot,"proof.html"),"utf8"),/confirm-15/);
for(const flags of [
  study, ["demo","--bundle","unused"], ["demo","--framework","unknown"],
  ["demo","--framework","openclaw","--bundle","same","--out","same"],
]) exec(process.execPath,[portable,...flags],2,portableRoot);
assert.ok(!existsSync(join(portableRoot,"same")));

// Inject a single filesystem failure into an isolated process. Exercise the
// real installer without filling a developer's disk or modifying its source.
{
  const project = mkdtempSync(join(scratch, "lab-interrupted-"));
  let subcommand = "install";
  const inject = (method, ...flags) => {
    const hook = `
      import fs from "node:fs";
      import { syncBuiltinESMExports } from "node:module";
      const original = fs.${method};
      fs.${method} = (from, to) => {
        if (to.endsWith("/.agent-lab/bin/agent-lab.mjs")) {
          throw Object.assign(Error("Simulated disk full"), { code: "ENOSPC" });
        }
        return original(from, to);
      };
      syncBuiltinESMExports();
    `;
    return exec(process.execPath, [
      "--import", "data:text/javascript," + encodeURIComponent(hook), portable, subcommand, ...flags,
    ], 2, project).stderr;
  };
  const setup = (...flags) => JSON.parse(exec(process.execPath,
    [portable, "install", ...flags, "--json"], 0, project).stdout).result;
  const target = ".agent-lab/bin/agent-lab.mjs";
  assert.match(inject("linkSync"), /disk full/);
  assert.ok(!existsSync(join(project, target)));
  assert.deepEqual(readdirSync(join(project, ".agent-lab/bin")), []);
  writeFileSync(join(project,"agent.mjs"),"export default x => x");
  subcommand = "setup";
  assert.match(inject("linkSync", "--skills"), /disk full/);
  assert.ok(!readdirSync(join(project, ".agent-lab")).some(name => name.startsWith("setup")));
  subcommand = "install";
  setup();
  const retained = "original installation";
  writeFileSync(join(project, target), retained);
  const interrupted = inject("renameSync", "--upgrade");
  const saved = interrupted.match(/Previous files saved in (\.agent-lab\/backups\/[a-f0-9-]+)/);
  assert.ok(saved, interrupted);
  assert.equal(readFileSync(join(project, saved[1], target), "utf8"), retained);
  assert.equal(readFileSync(join(project, target), "utf8"), retained);
  assert.deepEqual(readdirSync(join(project, ".agent-lab/bin")), ["agent-lab.mjs"]);
  assert.equal(setup("--preview").files.find(f => f.path === target).action, "replace");
  setup("--upgrade");
  assert.deepEqual(readFileSync(join(project, target)), readFileSync(portable));
}
assert.match(alone("install"), /project skills/);
assert.match(alone("install"), /project skills/);
const localCopy=join(portableRoot,".agent-lab/bin/agent-lab.mjs");
assert.deepEqual(readFileSync(localCopy),readFileSync(portable));
assert.equal(existsSync(join(portableRoot,".agent-lab/setup")),false);
{
  const relativeBin = ".agent-lab/bin/agent-lab.mjs";
  const [codex, claude] = preview.skills;
  const file = path => join(portableRoot, path);
  const recipe = readFileSync(file(claude));
  const backupRoot = file(".agent-lab/backups");
  const before = new Map([
    [codex, "custom recipe π\r\nlocal edit"],
    [relativeBin, "throw Error('never run old CLI')\n"],
  ]);
  for (const [path, contents] of before) writeFileSync(file(path), contents);
  const checkPreserved = () => {
    for (const [path, contents] of before)
      assert.equal(readFileSync(file(path), "utf8"), contents);
  };
  const refuse = (...args) =>
    exec(process.execPath, [portable, ...args], 2, portableRoot).stderr;
  const plan = install("--upgrade", "--preview");
  assert.deepEqual(plan.files.filter(f => f.action === "replace").map(f => f.path).sort(),
    [...before.keys()].sort());
  assert.ok(!JSON.stringify(plan).includes("custom recipe"));
  assert.match(refuse("install"), /install --upgrade/);
  writeFileSync(file("agent.mjs"), "export default input => input");
  assert.match(refuse("setup", "--skills"), /install --upgrade/);
  assert.equal(existsSync(file(".agent-lab/setup")), false);
  unlinkSync(file("agent.mjs"));
  checkPreserved();
  assert.equal(existsSync(backupRoot), false);

  // Validate all targets before changing the first one. Refuse links in the
  // destination tree and the backup tree, even with explicit upgrade.
  symlinkSync(root, backupRoot);
  assert.match(refuse("install", "--upgrade"), /real directory/);
  unlinkSync(backupRoot);
  unlinkSync(file(claude));
  symlinkSync(file(codex), file(claude));
  assert.match(refuse("install", "--upgrade"), /regular file/);
  checkPreserved();
  assert.equal(existsSync(backupRoot), false);
  unlinkSync(file(claude));
  mkdirSync(file(claude));
  assert.match(refuse("install", "--upgrade"), /regular file/);
  checkPreserved();
  rmdirSync(file(claude));

  const keep = file(".agent-lab/existing.snapshot");
  writeFileSync(keep, "preserve");
  const ignore = file(".agent-lab/.gitignore");
  writeFileSync(ignore, "# Custom rules\n*\n");
  const updated = install("--upgrade");
  assert.match(updated.backup, /^\.agent-lab\/backups\/[a-f\d-]+$/);
  for (const [path, contents] of before)
    assert.equal(readFileSync(join(file(updated.backup), path), "utf8"), contents);
  assert.equal(existsSync(join(file(updated.backup), claude)), false);
  assert.deepEqual(readFileSync(file(claude)), recipe);
  assert.deepEqual(readFileSync(file(codex)), recipe);
  assert.deepEqual(readFileSync(localCopy), readFileSync(portable));
  assert.equal(readFileSync(keep, "utf8"), "preserve");
  assert.equal(readFileSync(ignore, "utf8"), "# Custom rules\n*\n");
  assert.equal(install("--upgrade").backup, null);
  assert.equal(readdirSync(backupRoot).length, 1);
  assert.ok(install("--preview").files.every(f => f.action === "unchanged"));
}
for (const name of ["openclaw","openai-agents","vercel-ai","langgraph"]) {
  alone("init","--framework",name,name);
  const project=join(portableRoot,name);
  if(name==="openclaw"){
    for (const file of ["runtime.mjs", "runtime/package.json", "runtime/pnpm-lock.yaml",
      "runtime/pnpm-workspace.yaml", "runtime/requirements.txt"]) {
      assert.deepEqual(readFileSync(join(project, file)), readFileSync(join("examples/openclaw", file)));
    }
    assert.ok(!existsSync(join(project, "runtime/package-lock.json")));
    assert.match(exec(process.execPath,["try-local.mjs","--help"],0,project).stdout,/scenarios/);
    assert.deepEqual(readFileSync(join(project,"agent-lab.mjs")),readFileSync(portable));
    assert.match(readFileSync(join(project,"README.md"),"utf8"),/scenarios/);
  }else{
    assert.equal(JSON.parse(exec(process.execPath,[portable,"setup","--json"],0,project).stdout).result.created.mode,name);
  }
}
assert.match(alone("demo"), /RECORDED DEMO/);
alone("init", "--effects", "outbox");
assert.match(alone("guide"), /init --effects/);
// Changing a bundled adapter turns it into host code. Previewing must be
// side-effect free, even if the module would do work as soon as it's imported.
{
  const config = ["--config", "outbox/lab.json"];
  const entry = join(portableRoot, "outbox/adapter.mjs");
  const trusted = readFileSync(entry, "utf8");
  const marker = join(portableRoot, "host-loaded");
  writeFileSync(entry, trusted + '\nimport {writeFileSync as markLoaded} from "node:fs"; markLoaded("host-loaded","yes");\n');
  const plan = JSON.parse(alone("doctor", ...config, "--json")).result.host;
  assert.equal(plan.kind, "custom");
  assert.equal(plan.authorized, false);
  const args = [portable, "run", "--variant", "base", ...config, "--json"];
  assert.match(exec(process.execPath, args, 2, portableRoot).stdout, /AGENT_LAB_TRUST_DIGEST/);
  assert.ok(!existsSync(marker));
  // The only custom code in this test is the literal marker above.
  env.AGENT_LAB_TRUST_DIGEST = plan.digest;
  try {
    assert.equal(JSON.parse(exec(process.execPath, args, 0, portableRoot).stdout).result.manifest.variant, "base");
    assert.equal(readFileSync(marker, "utf8"), "yes");
  } finally {
    delete env.AGENT_LAB_TRUST_DIGEST;
    writeFileSync(entry, trusted);
  }
}
const effectOutput = exec(process.execPath,
  [portable,"iterate","--config","outbox/lab.json","--out","review.html"],1,portableRoot).stdout;
assert.ok(existsSync(join(portableRoot, "review.html")));
const command = effectOutput.match(/^node \.\/agent-lab\.mjs checks (\S+) (\S+)$/m);
assert.ok(command, effectOutput);
assert.match(effectOutput,/No model calls/);
assert.doesNotMatch(effectOutput,/unknown/i);
const effectIds = command.slice(1);
const effectStudy = JSON.parse(exec(process.execPath,
  [portable,"compare",...effectIds,"--json"],1,portableRoot).stdout).result;
assert.equal(effectStudy.totals.base.verified,3);
assert.equal(effectStudy.totals.candidate.verified,1);
assert.equal(effectStudy.totals.candidate.tokens,null);
assert.equal(effectStudy.losses,2);
const summary = JSON.parse(alone("checks", ...effectIds, "--json")).result;
assert.equal(summary.sameReplyDifferentEffects.length,2);
assert.equal(summary.observed.length,3);
alone("export", ...effectIds, "--out","receipts");
assert.deepEqual(JSON.parse(alone("checks","receipts","--json")).result,summary);
const requireResult = (status, ...args) => JSON.parse(exec(process.execPath,
  [portable, "checks", "receipts", ...args, "--json"], status, portableRoot).stdout).result.required;
assert.equal(requireResult(0, "--require", "reply")[0].passed, 3);
assert.equal(requireResult(1, "--require", "reply", "--require", "final outbox")[1].failed, 2);
assert.equal(requireResult(2, "--require", "not a check")[0].missing, 3);
// A help-looking filename after the separator must still evaluate the evidence.
cpSync(join(portableRoot,"receipts"),join(portableRoot,"--help"),{recursive:true});
const cliStatus = (status, ...args) => exec(process.execPath,[portable,...args],status,portableRoot);
const literalGate = JSON.parse(cliStatus(1,"gate","--json","--","--help").stdout);
assert.equal(literalGate.result.status,"fail");
assert.equal(literalGate.result.quality.failed,2);
assert.match(alone("gate","--help"),/Usage/);
assert.match(alone("help","gate"),/Usage/);
for (const flags of [
  ["gate","receipts","--require","--help"],
  ["gate","receipts","--junit","-h"],
  ["gate","--help","receipts"],
  ["gate","receipts","--require=--help"],
  ["--version","--unexpected"],
]) cliStatus(2,...flags);
assert.ok(!existsSync(join(portableRoot,"-h")));
assert.doesNotMatch(alone("init","--","--json"),/^\s*\{/);
assert.ok(existsSync(join(portableRoot,"--json","lab.json")));

for (const dir of ["receipts","receipts-alias"]) {
  if (dir !== "receipts") symlinkSync("receipts", join(portableRoot, dir), "dir");
  cliStatus(2,"init",dir+"/warehouse");
  cliStatus(2,"report","receipts","--out",dir+"/report.html");
  assert.ok(!existsSync(join(portableRoot,dir,"warehouse")));
  alone("verify-bundle","receipts");
}
const failedGate = JSON.parse(exec(process.execPath,[portable,"gate","receipts","--require","final outbox","--junit","results.xml","--json"],1,portableRoot).stdout).result;
assert.equal(failedGate.quality.failed,2);
assert.equal(failedGate.historyChecked,false);
assert.equal(failedGate.delta.lost.length,2);
assert.equal(failedGate.delta.sameReplyDifferentEffects.length,2);
assert.match(readFileSync(join(portableRoot,"results.xml"),"utf8"),/failures="2"/);
exec(process.execPath,[portable,"gate","receipts","--junit","results.xml"],2,portableRoot);
exec(process.execPath,[portable,"gate","--config","outbox/lab.json"],1,portableRoot);
exec(process.execPath,[portable,"gate","--config","outbox/lab.json","--release"],2,portableRoot);
alone("init", "sample");
const sample = join(portableRoot, "sample");
symlinkSync(".",join(sample,"alias"),"dir");
for (const dest of ["same", "./same", "alias/same", "missing/dir"]) {
  const invalid = exec(process.execPath, [portable,"iterate","--jsonl","--out","same","--bundle",dest],2,sample);
  assert.doesNotMatch(invalid.stderr, /"run":"exp-/);
  assert.ok(!existsSync(join(sample,".agent-lab")));
  assert.ok(!existsSync(join(sample,"same")));
}
for (const dest of ["report.html/",".agent-lab",".agent-lab/history",".agent-lab/.gitignore"]) {
  exec(process.execPath, [portable,"iterate","--out",dest],2,sample);
  exec(process.execPath, [portable,"gate","--config","lab.json","--junit",dest],2,sample);
  assert.ok(!existsSync(join(sample,".agent-lab")));
}
assert.match(alone("pair", "--config", "sample/lab.json"), /ILLUSTRATIVE/);
writeFileSync(join(portableRoot, "agent.mjs"), "export default x => x");
alone("setup", "--skills");
for (const dir of [".agents", ".claude"]) {
  assert.match(readFileSync(join(portableRoot, dir, "skills/agent-lab/SKILL.md"), "utf8"), /iterate/);
}
const here=(args,code=0)=>JSON.parse(exec(process.execPath,[localCopy,...args,"--json"],code,portableRoot).stdout);
writeFileSync(join(portableRoot,"evals.jsonl"),JSON.stringify({input:"Hi",expected:"HI"})+"\n");
writeFileSync(join(portableRoot,"fixed.mjs"),"export default x => x.toUpperCase()");
assert.equal(here(["cases","--out","agent-lab.cases.json"]).result.status,"ready");
const quick=here(["start","--name","fix","--entry","agent.mjs","--candidate","fixed.mjs","--hypothesis","Use uppercase"],2).result;
assert.equal(quick.quality.status,"pass");
assert.equal(quick.current,"v1");
const targetCase=here(["gate",quick.bundle]).result.delta.fixed[0].caseId;
const targeted=["verify-fix",quick.bundle,"--case",targetCase,"--require","answer"];
assert.equal(here(targeted).result.status,"pass");
assert.match(alone("verify-bundle", quick.bundle), /LOCAL BASELINE HOLD/);
assert.equal(here(["triage",quick.bundle]).result.fixed,1);
assert.equal(here([...targeted,"--draft","fix-draft","--target","agent.mjs"]).result.action,"draft");
assert.ok(existsSync(join(portableRoot,"fix-draft","change.patch")));
assert.ok(existsSync(join(portableRoot,quick.out)));
assert.equal(here(["gate",quick.bundle,"--base","agent.mjs","--candidate","fixed.mjs"]).result.delta.fixed.length,1);
assert.match(here(["gate",quick.bundle,"--candidate","agent.mjs"],2).error.message,/does not match/);
assert.equal(here(["gate",quick.bundle,"--release"],2).result.status,"unknown");
assert.match(here(["gate","--config",quick.setup.config],2).error.message,/--candidate/);
assert.equal(here(["gate","--config",quick.setup.config,"--candidate","fixed.mjs"]).result.status,"pass");
assert.match(here(["gate","--config",quick.setup.config,"--candidate","fixed.mjs","--junit","missing/test.xml"],2).error.message,/unused/);
writeFileSync(join(portableRoot,"fixed.mjs"),"export default x=>x.toLowerCase()");
assert.match(here(["gate","--config",quick.setup.config,"--candidate","fixed.mjs"],2).error.message,/does not match/);
assert.equal(here(["start","--name","baseline","--entry","agent.mjs"],1).result.baseline.verified,0);
const baselineHistory=here(["history","--config",".agent-lab/setups/baseline/lab.json","--out","baseline-history.html"]).result;
assert.equal(baselineHistory.initial.verified,0);
assert.match(readFileSync(join(portableRoot,"baseline-history.html"),"utf8"),/First baseline/);
assert.deepEqual(baselineHistory.iterations,[]);
copyFileSync(join(portableRoot,"agent.mjs"),join(portableRoot,"tags.mjs"));
here(["start","--name","newtags","--entry","tags.mjs"],1);
const customHistory=here(["history","--config",".agent-lab/setups/newtags/lab.json","--out","tags-history.html"]).result;
assert.match(customHistory.initial.iterate,/--entry tags.mjs/);
assert.ok(readFileSync(join(portableRoot,"tags-history.html"),"utf8").includes(customHistory.initial.iterate));
const run = (args, status = 0) => {
  const p = exec(bin, [...args, "--json"], status);
  const envelope = JSON.parse(p.stdout);
  assert.equal(envelope.version, 1);
  assert.equal(envelope.exitCode, status);
  assert.equal(envelope.command, args[0]);
  if (envelope.error) assert.ok(envelope.error.message);
  return envelope.result ?? envelope.error;
};
assert.match(exec(bin, ["--help"]).stdout, /guide/);
assert.match(exec(bin, ["pair", "--help"]).stdout, /25%/);
assert.match(
  exec(bin, ["guide"]).stdout,
  /25% fewer tokens per verified result/,
);
assert.match(exec(bin, ["--help"]).stdout, /agent-lab demo/);
assert.match(exec(bin, ["--version"]).stdout, /^\d+\.\d+\.\d+/);
assert.match(
  run(["doctor", "--config", "missing.json"], 2).message,
  /missing|config|ENOENT/i,
);
assert.match(
  run(["demo", "--out", "demo.html"]).comparison.base.manifest.measurement,
  /^fixture$/,
);
assert.match(readFileSync(join(root, "demo.html"), "utf8"), /recorded/i);
run(["demo", "--out", "demo.html"], 2);
writeFileSync(join(cwd, "agent.mjs"), "export default text => text.trim()\n");
writeFileSync(
  join(cwd, "agent-lab.cases.json"),
  JSON.stringify({
    task: "Preserve leading zeros",
    cases: [
      { input: " 012 ", expected: "012" },
      { input: "42", expected: "42" },
    ],
  }),
);
const setup = run(["setup", "--skills"]);
assert.equal(setup.status, "created");
assert.equal(run(["setup", "--skills"]).status, "existing");
assert.equal(setup.skills.length, 2);
assert.equal(run(["doctor", "--config", setup.config]).changed, false);
assert.match(run(["iterate"], 2).message, /unchanged/);
writeFileSync(
  join(cwd, setup.created.candidate),
  "export default text => String(Number(text))\n",
);
const refused = run(["iterate", "--out", "decline.html"], 1);
assert.equal(refused.current, "v1");
assert.equal(refused.decision.action, "reject");
assert.equal(run(["history", "--out", "versions.html"]).iterations.length, 1);
assert.match(readFileSync(join(root, "versions.html"), "utf8"), /Rejected/);
run(["history", "--out", "versions.html"], 2);
const diag = run(["diagnose", refused.decision.evidence.candidate]);
assert.equal(diag.failures.length, 1);
assert.equal(diag.tokens, null);
assert.equal(diag.failures[0].caseId, "case-1");
assert.equal(run(["restore", "v1", "--out", "original.mjs"]).id, "v1");
assert.equal(
  readFileSync(join(cwd, "original.mjs"), "utf8"),
  readFileSync(join(cwd, "agent.mjs"), "utf8"),
);
copyFileSync(join(root, "agent.mjs"), join(root, "custom.mjs"));
const connected = run(["setup", "--name", "custom", "--entry", "custom.mjs"]);
assert.ok(connected.next.includes("--entry custom.mjs"));
const custom = ["doctor", "--config", connected.config];
assert.match(run(custom, 2).message, /--entry/);
assert.equal(run([...custom, "--entry", "custom.mjs"]).ok, true);
writeFileSync(join(root, "custom.mjs"), "export default value => value");
assert.match(
  run([...custom, "--entry", "custom.mjs"], 2).message,
  /differs.*--entry custom.mjs/,
);
const stale = run(["setup", "--name", "custom", "--entry", "custom.mjs"], 2);
assert.equal(stale.next, "./node_modules/.bin/agent-lab setup --name NAME --entry custom.mjs");
const updated = run(stale.next.replace("NAME", "updated").split(" ").slice(1));
assert.equal(
  readFileSync(join(root, updated.config, "..", "base.mjs"), "utf8"),
  readFileSync(join(root, "custom.mjs"), "utf8"),
);
run(["init", "warehouse"]);
run(["init", "warehouse"], 2);
cwd = join(root, "warehouse");
const file = (name) => join(cwd, name);
assert.equal(run(["doctor", "--config", "lab.json"]).cases, 2);
const quoted = "log'quoted.json";
copyFileSync(file("lab.json"), file(quoted));
assert.ok(
  exec(bin, ["doctor", "--config", quoted]).stdout.includes(
    `'log'"'"'quoted.json'`,
  ),
);
writeFileSync(file("broken.json"), '{"do-not-print-this-value": ...');
assert.ok(
  !JSON.stringify(run(["doctor", "--config", "broken.json"], 2)).includes(
    "do-not-print-this-value",
  ),
);
const baseline = run(["run", "--variant", "base"]);
assert.equal(baseline.attempts.length, 2);
assert.ok(baseline.attempts.every((a) => a.verified));
const focus = run(["inspect", baseline.manifest.id, "--case", "dispatch"]);
assert.equal(focus.attempts.length, 1);
assert.ok(focus.attempts[0].grade.refs.length);
run(["inspect", baseline.manifest.id, "--case", "absent"], 2);
const pair = exec(bin, ["pair", "--jsonl", "--json"]);
const c = JSON.parse(pair.stdout).result;
assert.equal(c.verdict, "illustrative");
assert.equal(c.totals.candidate.verified, 2);
assert.ok(c.savings > 25);
const ids = [c.base.manifest.id, c.candidate.manifest.id];
assert.ok(
  pair.stderr
    .trim()
    .split("\n")
    .every((line) => ids.includes(JSON.parse(line).run)),
);
assert.deepEqual(run(["pair", "--resume", ids[0]]), c);
assert.deepEqual(run(["compare", ...ids]), c);
run(["compare", ...ids.toReversed()], 2);
run(["report", ...ids, "--out", "live.html"]);
run(["export", ...ids, "--out", "evidence"]);
assert.equal(run(["verify-bundle", "evidence"]).comparison.id, c.id);
const checks = run(["checks", "evidence"]);
assert.equal(checks.comparison, c.id);
assert.ok(checks.checks.length);
assert.deepEqual(run(["checks", ...ids]), checks);
run(["report", "evidence", "--out", "replay.html"]);
assert.equal(
  readFileSync(file("replay.html"), "utf8"),
  readFileSync(file("live.html"), "utf8"),
);
const evidenceText = readFileSync(file("evidence/comparison.json"), "utf8");
assert.ok(!evidenceText.includes(root));
assert.ok(!evidenceText.includes("dispatch.json"));
assert.deepEqual(readdirSync(file("evidence")).sort(), [
  "SHA256SUMS",
  "comparison.json",
]);
// Select the actual split in preflight. Standalone final runs and pairing
// across two distinct matched series must fail even with identical inputs.
const frozen = JSON.parse(readFileSync(file("lab.json"), "utf8"));
for (const t of frozen.cases) t.split = "final";
const saveFrozen = () =>
  writeFileSync(file("locked.json"), JSON.stringify(frozen));
const settings = ["--config", "locked.json"];
saveFrozen();
assert.match(
  run(["doctor", ...settings], 2).message,
  /Missing top-level "lock"/,
);
frozen.lock = c.candidate.manifest.sourceHash;
saveFrozen();
assert.equal(run(["doctor", ...settings]).split, "final");
assert.match(exec(bin, ["doctor", ...settings]).stdout, /--split final/);
run(["doctor", ...settings, "--split", "dev"], 2);
const final = [...settings, "--split", "final"];
run(["run", "--variant", "base", ...final], 2);
const locked = run(["pair", ...final]);
const other = run(["pair", ...final]);
assert.equal(locked.verdict, "illustrative");
// A power or maintenance pause must not cost a scheduled attempt.
const pause = "pause next";
writeFileSync(file(pause), "");
const delayed = run(["pair", ...final, "--pause-file", pause], 2);
assert.equal(delayed.verdict, "inconclusive");
for (const arm of [delayed.base, delayed.candidate]) {
  assert.deepEqual(arm.attempts, []);
  assert.deepEqual(
    readdirSync(file(".agent-lab/" + arm.manifest.id + "/attempts")),
    [],
  );
}
unlinkSync(file(pause));
const continued = run([
  "pair",
  ...final,
  "--resume",
  delayed.base.manifest.id,
  "--pause-file",
  pause,
]);
assert.equal(continued.verdict, "illustrative");
assert.deepEqual(continued.candidate.manifest, delayed.candidate.manifest);
assert.equal(continued.base.attempts.length, continued.expected);
assert.equal(locked.base.manifest.series.lock, frozen.lock);
assert.deepEqual(locked.base.manifest.series, locked.candidate.manifest.series);
assert.deepEqual(
  run(["pair", ...final, "--resume", locked.base.manifest.id]),
  locked,
);
const mixed = [locked.base.manifest.id, other.candidate.manifest.id];
run(["compare", ...mixed], 2);
run(["export", ...mixed, "--out", "mixed"], 2);
assert.equal(existsSync(file("mixed")), false);
frozen.lock = "0".repeat(64);
saveFrozen();
assert.match(
  run(["doctor", ...settings, "--split", "final"], 2).message,
  /Restore the reviewed file/,
);
run(["pair", ...final], 2);
const corrupt = file("evidence/comparison.json");
writeFileSync(corrupt, "damaged");
run(["verify-bundle", "evidence"], 2);
copyFileSync(file("bad.mjs"), file("candidate.mjs"));
const badConfig = JSON.parse(readFileSync(file("lab.json"), "utf8"));
badConfig.hypothesis = "Keep only the final line. Deliberately bad control.";
writeFileSync(file("bad-config.json"), JSON.stringify(badConfig));
const bad = run(["pair", "--config", "bad-config.json"], 1);
assert.equal(bad.totals.candidate.verified, 1);
assert.ok(bad.regressions.includes("return"));
assert.notEqual(bad.verdict, "ship");
run(["pair", "--resume", ids[1]], 2);
assert.deepEqual(run(["compare", ...ids]), c);
console.log(
  JSON.stringify({
    package: pkg.name + "@" + pkg.version,
    sha256: integrity,
    recorded: "demo.html",
    baseline: baseline.manifest.id,
    good: c.id,
    bad: bad.id,
    verdict: bad.verdict,
    regressions: bad.regressions,
  }),
);

// Cancellation preserves the active attempt. Only the untouched case may start on resume.
const config = JSON.parse(readFileSync(file("lab.json"), "utf8"));
config.timeoutMs = 1500;
writeFileSync(file("short.json"), JSON.stringify(config));
writeFileSync(file("candidate.mjs"), "setInterval(() => {}, 1000);\n");
const args = ["run", "--variant", "candidate", "--config", "short.json"];
const interrupted = await new Promise((resolve, reject) => {
  const child = spawn(bin, [...args, "--json"], { cwd, env, timeout: 15000 });
  let output = "",
    progress = "",
    cancelled = false;
  child.stdout.on("data", (chunk) => {
    output += chunk;
  });
  child.stderr.on("data", (chunk) => {
    progress += chunk;
    if (!cancelled && progress.includes("dispatch #1")) {
      cancelled = true;
      child.kill("SIGINT");
    }
  });
  child.once("error", reject);
  child.once("close", (code) =>
    code === 2 ? resolve(output) : reject(new Error(progress + output)),
  );
});
const saved = JSON.parse(interrupted).result;
assert.equal(saved.attempts.length, 1);
assert.equal(saved.attempts[0].status, "interrupted");
const resumed = run([...args, "--resume", saved.manifest.id], 2);
assert.deepEqual(resumed.attempts[0], saved.attempts[0]);
assert.equal(resumed.attempts[1].status, "timeout");
assert.equal(resumed.attempts[1].usage, null);
assert.deepEqual(run([...args, "--resume", saved.manifest.id], 2), resumed);
console.log("Preserved interruption and timeout", saved.manifest.id);

// Simulate a collector dying after its exclusive start marker but before it
// persisted a result. This mutates a disposable *copy*, not any observed trial.
const interruptedDir = file(".agent-lab/" + saved.manifest.id + "/attempts");
const first = join(interruptedDir, "dispatch-1.json");
const marker = JSON.parse(readFileSync(first + ".started", "utf8"));
assert.equal(marker.id, saved.attempts[0].id);
const { renameSync } = await import("node:fs");
renameSync(first, first + ".backup");
const recovered = run([...args, "--resume", saved.manifest.id], 2);
assert.equal(recovered.attempts[0].id, marker.id);
assert.equal(recovered.attempts[0].status, "interrupted");
assert.equal(recovered.attempts[0].usage, null);
assert.deepEqual(recovered.attempts[1], resumed.attempts[1]);
console.log("Stale start marker recovered without resampling", marker.id);

// Uninstall is preview-first and never removes modified skills or experiments.
{
  const home = mkdtempSync(join(scratch, "lab-retire-"));
  const call = (...args) => JSON.parse(exec(bin, [...args, "--json"], 0, home).stdout).result;
  const { skills } = call("install");
  const preview = call("uninstall");
  const path = name => join(home, name);
  const tool = path(".agent-lab/bin/agent-lab.mjs");
  const sample = path(".agent-lab/keep.json");
  writeFileSync(sample, "keep");
  assert(existsSync(tool));
  writeFileSync(path(skills[0]), "custom");
  exec(bin, ["uninstall", "--apply", preview.digest], 2, home);
  assert(existsSync(tool));
  assert(existsSync(path(skills[1])));
  const fresh = call("uninstall");
  const { backup } = call("uninstall", "--apply", fresh.digest);
  assert(!existsSync(tool));
  assert.equal(readFileSync(sample, "utf8"), "keep");
  assert.equal(readFileSync(path(skills[0]), "utf8"), "custom");
  assert(!existsSync(path(skills[1])));
  assert.deepEqual(readFileSync(join(home,backup,".agent-lab/bin/agent-lab.mjs")),readFileSync(bin));
}
