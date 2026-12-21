// Distribution-only checks. Use a new starter and synthetic guests with no
// provider credentials or project dependencies.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

export async function verifyCollection(portable, scratch) {
  await verifyLauncher(portable, scratch);
  const root = mkdtempSync(join(scratch, "lab-collector-"));
  const env = { PATH: process.env.PATH, HOME: root, TMPDIR: root, NO_COLOR: "1" };
  const cwd = join(root, "warehouse");
  const file = name => join(cwd, name);
  const write = (name, data) => writeFileSync(file(name), data);
  const read = name => readFileSync(file(name), "utf8");
  function cli(status, ...args) {
    const p = spawnSync(process.execPath, [portable, ...args, "--json"], {
      cwd: args[0] === "init" ? root : cwd, env, encoding: "utf8", timeout: 120000,
    });
    assert.ifError(p.error);
    assert.equal(p.status, status, args.join(" ") + ": " + (p.stderr + p.stdout).slice(0, 1500));
    const body = JSON.parse(p.stdout);
    assert.equal(body.exitCode, status);
    return { result: body.result, stderr: p.stderr };
  }

  cli(0, "init", "warehouse");
  const config = JSON.parse(read("lab.json"));
  const lf = cli(0, "pair").result;
  assert.equal(lf.totals.candidate.verified, 2);
  for (const { source } of config.cases)
    write(source, read(source).replaceAll(/\r?\n/g, "\r\n"));
  const crlf = cli(0, "pair").result;
  for (const role of ["base", "candidate"]) {
    assert.equal(crlf.totals[role].verified, 2);
    assert.equal(crlf.totals[role].tokens, lf.totals[role].tokens);
    const before = lf[role].manifest.cases;
    for (const [i, task] of crlf[role].manifest.cases.entries()) {
      assert.equal(task.source, read(config.cases[i].source));
      assert.notEqual(task.sourceHash, before[i].sourceHash);
    }
  }

  // Read live launch order. Sorting the sealed attempts would hide a bias.
  for (const seed of [0, 1, 42, Number.MAX_SAFE_INTEGER - 1, Number.MAX_SAFE_INTEGER]) {
    write("lab.json", JSON.stringify({ ...config, seed, trials: 2 }));
    const { result, stderr } = cli(0, "pair", "--jsonl");
    const ids = { [result.base.manifest.id]: "base", [result.candidate.manifest.id]: "candidate" };
    const launches = stderr.trim().split("\n").map(line => JSON.parse(line))
      .filter(row => / #\d+$/.test(row.message));
    const starts = seed % 2 ? ["base", "candidate", "candidate", "base"]
      : ["candidate", "base", "base", "candidate"];
    const slots = ["dispatch #1", "return #1", "dispatch #2", "return #2"];
    assert.deepEqual(launches.map(row => row.message), slots.flatMap(s => [s, s]));
    assert.deepEqual(launches.map(row => ids[row.run]),
      starts.flatMap(first => [first, first === "base" ? "candidate" : "base"]), "seed " + seed);
  }

  // Split one legal code point across writes. Preserve all bytes of malformed
  // data privately, even if an otherwise correct answer follows that byte.
  write("lab.json", JSON.stringify({ ...config, cases: [config.cases[0]] }));
  const answer = "L0004 STATE shipped";
  const tool = JSON.stringify({ type: "tool", id: "scan", name: "read", args: {},
    result: answer + "\nNOTE", error: false });
  const final = JSON.stringify({ type: "final", answer, calls: 0,
    usage: { input: 5, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 6 } });
  const [head, tail] = tool.split("NOTE");
  const rest = Buffer.from(tail + "\n" + final + "\n");
  for (const [kind, chunks] of [
    ["valid", [Buffer.from(head + " "), Buffer.from([0xe2]), Buffer.from([0x98, 0x83]), rest]],
    ["invalid", [Buffer.from(head), Buffer.from([0xff]), rest]],
    ["truncated", [Buffer.from(head + "ok"), rest, Buffer.from([0xf0, 0x9f])]],
  ]) {
    write("candidate.mjs", chunks.map(chunk =>
      "process.stdout.write(Buffer.from(" + JSON.stringify([...chunk]) + "));" +
      "await new Promise(done => setTimeout(done, 25));"
    ).join("\n"));
    const valid = kind === "valid";
    const { result } = cli(valid ? 0 : 2, "run", "--variant", "candidate");
    const [attempt] = result.attempts;
    assert.equal(attempt.verified, valid, kind);
    assert.equal(attempt.status, valid ? "complete" : "error");
    const dir = ".agent-lab/" + result.manifest.id + "/private/" + attempt.id;
    const log = file(dir + "/events.jsonl");
    assert.deepEqual(readFileSync(log), Buffer.concat(chunks));
    assert.equal(statSync(log).mode & 0o077, 0);
    if (!valid) {
      assert.equal(attempt.grade, null);
      assert.match(read(dir + "/error.txt"), /UTF-8/);
    }
  }

  // macOS guests have a writable per-attempt HOME. Signal only the synthetic
  // collector we spawned and confirm the guest cannot outlive its lease.
  if (process.platform !== "darwin") return;
  write("lab.json", JSON.stringify({ ...config, timeoutMs: 1200 }));
  write("candidate.mjs", `
    import { writeFileSync } from "node:fs";
    writeFileSync(process.env.HOME + "/ready", "");
    await new Promise(done => setTimeout(done, 1700));
    writeFileSync(process.env.HOME + "/finished", "");
  `);
  const before = new Set(readdirSync(file(".agent-lab")));
  const run = ["run", "--variant", "candidate"];
  const child = spawn(process.execPath, [portable, ...run, "--json"], {
    cwd, env, timeout: 15000, stdio: "ignore",
  });
  const stopped = new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", (code, signal) => resolve(signal ?? code));
  });
  let runId, guest;
  try {
    for (let i = 0; i < 500; i++) {
      runId ??= readdirSync(file(".agent-lab")).find(s => s.startsWith("exp-") && !before.has(s));
      if (runId) {
        const dir = file(".agent-lab/" + runId);
        const name = readdirSync(dir).find(s => s.startsWith("guest-"));
        if (name && existsSync(join(dir, name, "home", "ready"))) {
          guest = join(dir, name);
          break;
        }
      }
      await delay(10);
    }
    assert.ok(guest, "guest failed to reach the ready marker");
  } finally {
    child.kill("SIGKILL");
    await stopped;
  }
  assert.equal(await stopped, "SIGKILL");
  await delay(2100);
  assert.equal(existsSync(join(guest, "home", "finished")), false);
  const { result } = cli(2, ...run, "--resume", runId);
  assert.deepEqual(result.attempts.map(a => a.status), ["interrupted", "timeout"]);
  assert.ok(guest.endsWith("guest-" + result.attempts[0].id));
  assert.ok(result.attempts.every(a => a.usage === null));
  assert.equal(existsSync(guest), false);
}

// Both supported launchers must pass the same argument vector to a guest.
// Check the raw guest output as well as the independent verifier result.
export async function verifyLauncher(portable, scratch, platform = process.platform) {
  const cwd = mkdtempSync(join(scratch, "lab-argv-"));
  const write = (name, data) => writeFileSync(join(cwd, name), data);
  const env = { PATH: process.env.PATH, HOME: cwd, TMPDIR: cwd, NO_COLOR: "1" };
  function cli(...args) {
    const p = spawnSync(process.execPath, [portable, ...args, "--json"], {
      cwd, env, encoding: "utf8", timeout: 45000,
    });
    assert.ifError(p.error);
    assert.equal(p.status, args[0] === "pair" ? 2 : 0, args.join(" ") + ": " + (p.stderr + p.stdout).slice(0, 2400));
    const body = JSON.parse(p.stdout);
    assert.ok(body.result, JSON.stringify(body.error));
    return body.result;
  }
  const args = ["alpha", "beta", "two words", "", "--option", "日本語", "a'b"];
  write("lab.json", JSON.stringify({
    version: 1, task: "Return arguments", measurement: "instrumented",
    hypothesis: "Preserve argument order", adapter: "recorder.mjs", verifier: "judge.mjs",
    base: "a", candidate: "b", trials: 1, timeoutMs: 15000,
    cases: [{ id: "arguments", group: "argv", split: "dev", source: "input", labels: "expected" }],
  }));
  write("input", "L0001 arguments");
  write("expected", JSON.stringify({ args, platform }));
  for (const [file, role] of [["a", "base"], ["b", "candidate"]])
    write(file, `console.log(JSON.stringify({role:"${role}",platform:process.platform,args:process.argv.slice(2)}));`);
  write("recorder.mjs", `
    import { chmodSync, writeFileSync } from "node:fs";
    import { join } from "node:path";
    export function doctor() { return "test-argv" }
    export async function invoke({code,cwd,home,execute,source,variant}) {
      const entry = join(cwd, "guest.mjs");
      writeFileSync(entry, code, { flag:"wx" });
      chmodSync(entry, 0o644);
      const args = [variant, ...${JSON.stringify(args)}];
      const answer = await execute({ cwd, home, entry, args });
      return {answer,calls:0,usage:null,events:["tool input","settled"],
        tools:[{id:"input", name:"read", args:{}, result:source, error:false, sent:null}],
        outcome:{before:"clean",after:"clean",changes:[]}};
    }
  `);
  write("judge.mjs", `
    import { readFileSync } from "node:fs";
    const {answer,labels}=JSON.parse(readFileSync(0,"utf8"));
    const {role,platform,args}=JSON.parse(answer);
    const correct=platform===labels.platform && JSON.stringify([role,...labels.args])===JSON.stringify(args);
    console.log(JSON.stringify({correct,citations:true,format:true,unsupported:false,abstained:false,
      checks:[{name:"args",pass:correct,detail:"Guest arguments"}],refs:[{toolId:"input",line:1,quote:"arguments"}]}));
  `);
  env.AGENT_LAB_TRUST_DIGEST = cli("doctor", "--config", "lab.json").host.digest;
  const pair = cli("pair");
  assert.deepEqual(pair.reasons, ["Token usage is unknown."]);
  for (const role of ["base", "candidate"]) {
    const { manifest, attempts } = pair[role];
    const [attempt] = attempts;
    assert.equal(attempt.verified, true);
    const raw = join(cwd, ".agent-lab", manifest.id, "private", attempt.id, "events.jsonl");
    assert.deepEqual(JSON.parse(readFileSync(raw, "utf8")), { role, platform, args: [role, ...args] });
  }
}
