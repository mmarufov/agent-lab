// Run the actual tarball executable with no checkout dependencies.
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import assert from "node:assert/strict";

export function verifySetup(portable, scratch) {
  const cwd = mkdtempSync(join(scratch, "lab-connect-"));
  const write = (path, text) => writeFileSync(join(cwd, path), text);
  const run = (expected, ...args) => {
    const p = spawnSync(process.execPath, [portable, ...args, "--json"], {
      cwd, encoding: "utf8", timeout: 60000,
      env: { HOME: cwd, TMPDIR: cwd, PATH: process.env.PATH },
    });
    assert.ifError(p.error);
    assert.equal(p.status, expected, (p.stderr + p.stdout).slice(0, 1000));
    return JSON.parse(p.stdout);
  };
  write("-agent.mjs", '// import {StateGraph} from "@langchain/langgraph"\nexport default () => "ok"');
  const rows = [{ input:"a", group:"Billing", expected:"ok" }, { input:"b", group:"billing", expected:"ok" }];
  const data = "agent-lab.cases.json";
  write("evals.json", JSON.stringify(rows));
  assert.match(run(2,"cases","evals.json","--out",data).error.message, /spelling/);
  assert.ok(!existsSync(join(cwd, data)));
  write(data, JSON.stringify({task:"echo",cases:rows}));
  const start = ["start", "--skills", "--entry=-agent.mjs"];
  assert.match(run(2,...start).error.message, /spelling/);
  for (const path of [".agent-lab", ".agents", ".claude"]) assert.ok(!existsSync(join(cwd, path)));
  // The whole original input must be verified even if serializing the
  // entire line a second time as a quote would exceed the grader limit.
  write(data, JSON.stringify({task:"echo",cases:[
    {input:'"'.repeat(300000),expected:"ok"},
    {input:"🙂".repeat(500) + "\\".repeat(9000),expected:"ok"},
  ]}));
  write("fix.mjs", 'export default () => "better"');
  mkdirSync(join(cwd, ".agent-lab"));
  write(".agent-lab/history", "reserved");
  run(2,...start,"--candidate","fix.mjs","--hypothesis","faster");
  assert.deepEqual(readdirSync(join(cwd,".agent-lab")), ["history"]);
  assert.ok(!existsSync(join(cwd,".agents")));
  unlinkSync(join(cwd,".agent-lab/history"));
  if (process.getuid() !== 0) {
    const privateDir = join(cwd, ".agents");
    mkdirSync(privateDir, { mode: 0o500 });
    try {
      run(2,...start);
      assert.deepEqual(readdirSync(join(cwd, ".agent-lab")), []);
    } finally {
      chmodSync(privateDir, 0o700);
    }
  }
  const { result } = run(0,...start);
  assert.equal(result.setup.created.mode, "standalone");
  assert.equal(result.baseline.verified, 2);
  assert.match(result.next, /--entry=-agent\.mjs/);
  const attempts = join(cwd,".agent-lab",result.baseline.run,"attempts");
  for (const file of readdirSync(attempts).filter(f => f.endsWith(".json"))) {
    const { grade } = JSON.parse(readFileSync(join(attempts,file),"utf8"));
    const quote = grade.refs[0].quote;
    assert.ok(quote.length && Array.from(quote).length <= 240 && quote.isWellFormed());
  }
}
