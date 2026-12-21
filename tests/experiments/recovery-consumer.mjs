// Exercise the actual distribution with an offline, synthetic host recorder.
// The only code trusted here is the fixture written below in a new directory.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export async function verifyRecovery(portable, scratch) {
  const cwd = mkdtempSync(join(scratch, "lab-recovery-"));
  const write = (name, text) => writeFileSync(join(cwd, name), text);
  function cli(status, config, digest, ...args) {
    const p = spawnSync(process.execPath, [portable, ...args, ...(config ? ["--config", config] : []), "--json"], {
      cwd,
      env: { PATH: process.env.PATH, HOME: cwd, TMPDIR: cwd, AGENT_LAB_TRUST_DIGEST: digest },
      encoding: "utf8",
      timeout: 30000,
    });
    assert.ifError(p.error);
    assert.equal(p.status, status, args.join(" ") + ": " + (p.stderr + p.stdout).slice(0, 1200));
    const body = JSON.parse(p.stdout);
    assert.equal(body.exitCode, status);
    return body.result ?? body.error;
  }

  write("original", "original\r\n");
  write("improved", "improved");
  write("labels", "{}");
  write("recorder.mjs", `
    import { existsSync } from "node:fs";
    export function doctor() { return "test recorder" }
    export async function invoke({source,variant}) {
      const n = variant === "base" ? 100 : 20;
      const usage = {input:n-1,output:1,cacheRead:0,cacheWrite:0,totalTokens:n};
      const initial = variant === "candidate" && existsSync("reset-error") ? "dirty" : "clean";
      await new Promise(done => setTimeout(done, variant === "base" ? 90 : 20));
      return {answer:source,events:["context text","assistant stop","settled"],calls:1,usage,
        callUsage:[usage], outcome:{before:initial,after:initial,changes:[]},
        tools:[{name:"attachment",id:"text",result:source,sent:source,args:{file:"source"},error:false}]};
    }
  `);
  write("judge.mjs", `
    import { readFileSync } from "node:fs";
    const {source,answer}=JSON.parse(readFileSync(0,"utf8"));
    console.log(JSON.stringify({correct:source===answer,citations:true,format:true,unsupported:false,abstained:false,
      checks:[{name:"echo",pass:source===answer,detail:"match"}],refs:[{toolId:"text",line:1,quote:source.slice(6)}]}));
  `);
  const cases = ["desk", "seat", "cup", "shelf"].map((id, i) => {
    write(id, "L0001 " + id);
    return { id, split: i < 2 ? "dev" : "final", group: id, source: id, labels: "labels" };
  });
  const config = {
    version: 1, task: "Repeat text", measurement: "provider", hypothesis: "Use fewer inputs",
    base: "original", candidate: "improved", adapter: "recorder.mjs", verifier: "judge.mjs",
    timeoutMs: 4000, trials: 2, cases,
  };
  function project(file, data) {
    write(file, JSON.stringify(data));
    const digest = cli(0, file, "", "doctor").host.digest;
    return (status, ...args) => cli(status, file, digest, ...args);
  }
  const lab = project("lab.json", config);
  const other = project("extra.json", {
    ...config, cases: cases.slice(2).map(row => ({ ...row, split: "dev" })),
  });

  // Reusing paused final data through a different config must block both
  // resume IDs, even when they would otherwise lead to a clear promotion.
  const dev = lab(2, "iterate");
  assert.equal(dev.current, "v1", dev.message);
  assert.equal(dev.decision.evidence.measured, true, JSON.stringify(dev.decision));
  const started = lab(2, "iterate", "--split", "final", "--max-tokens", "20");
  assert.ok(started.decision, "Expected a paused final, got " + JSON.stringify(started));
  assert.equal(started.pending, started.decision.evidence.base);
  assert.equal(other(0, "run", "--variant", "base").attempts.length, 4);
  for (const id of [started.pending, started.decision.evidence.candidate]) {
    const result = lab(2, "iterate", "--split", "final", "--resume", id, "--max-tokens", "500");
    assert.match(result.message, /fresh/);
  }
  const kept = lab(0, "history");
  assert.equal(kept.current, "v1");
  assert.equal(kept.iterations.at(-1).completed, 1);
  assert.equal(lab(0, "abandon", started.pending).current, "v1");

  // A bad host reset preserves both traces, the previous baseline and a way
  // to close the bad iteration. The invalid comparison cannot be resumed.
  write("reset-error", "");
  assert.match(lab(2, "iterate").message, /initial host state.*abandon/);
  const broken = lab(0, "history");
  const last = broken.iterations.at(-1);
  assert.equal(last.status, "incomparable");
  assert.equal(last.base, broken.pending);
  assert.equal(last.decision, undefined);
  assert.equal(broken.versions.length, 1);
  for (const id of [last.base, last.candidate]) {
    cli(0, "", "", "inspect", id);
    assert.match(lab(2, "iterate", "--resume", id).message, /abandon/);
  }
  lab(0, "restore", "v1", "--out", "recovered");
  assert.equal(readFileSync(join(cwd, "recovered"), "utf8"), "original\r\n");
  assert.equal(lab(0, "abandon", last.base).current, "v1");
  assert.equal(lab(0, "history").iterations.at(-1).status, "abandoned");
  rmSync(join(cwd, "reset-error"));
  assert.equal(lab(2, "iterate").pending, null);
}
