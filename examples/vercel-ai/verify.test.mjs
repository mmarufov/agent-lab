import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { checks } from "./checks.mjs";
import { toModelOutput } from "./project.mjs";
import { readBundle, verdict, verify, verifyAll } from "./verify.mjs";

const followUp = fileURLToPath(new URL("../../packages/cli/vercel-study/follow-up/validation", import.meta.url));

test("replay both cohorts without SDKs, models or saved grader code", () => {
  const reports = verifyAll();
  assert.deepEqual(reports.map(r => [r.ruleMatches, r.base.verified, r.candidate.verified, r.wins, r.losses]), [
    [3, 4, 6, 2, 0], [8, 12, 12, 0, 0], [4, 6, 8, 2, 0], [12, 11, 22, 11, 0],
  ]);
  assert.equal(reports[1].candidate.errors.falseBlock, 4);
  assert.deepEqual(reports[3].base.errors, { falseBlock: 6, falseClear: 0, wrongRun: 6, invalidFormat: 1 });
  assert.equal(reports[3].candidate.errors.wrongRun, 2);
});

test("the first projection retains reruns and order without mutating the application result", () => {
  const output = checks(215);
  const original = structuredClone(output);
  const { value } = toModelOutput({ output });
  assert.deepEqual(output, original);
  assert.deepEqual(value.map(r => r.id), [8124, 8123, 8125, 8176]);
  assert.equal(value[0].current, false);
  assert.equal(value[3].current, true);
  assert.ok(output[0].details_url && !value[0].details_url);
  assert.equal(verdict(value), "CLEAR");
});

test("missing inventory fails closed, a missing conclusion blocks, queue order beats severity", () => {
  const row = { id: 1, required: true, current: true, status: "completed", conclusion: "success" };
  assert.throws(() => verdict([]), /Missing required/);
  assert.throws(() => verdict([{ ...row, current: false }]), /Missing required/);
  assert.equal(verdict([{ ...row, conclusion: null }]), "BLOCK 1");
  assert.equal(verdict([
    { ...row, id: 9, status: "queued", conclusion: null },
    { ...row, conclusion: "failure" },
  ]), "BLOCK 9");
});

test("missing fields and omitted current rows are detected even if the answer still matches", () => {
  for (const change of [rows => delete rows[0].current, rows => rows.pop()]) {
    const data = readBundle(followUp);
    const a = data.candidate.attempts.find(a => a.caseId === "pr-447");
    const lookup = a.tools[1];
    const rows = JSON.parse(lookup.result);
    change(rows);
    lookup.sent = lookup.result = JSON.stringify(rows);
    assert.throws(() => verify(data), assert.AssertionError);
  }
});

test("reject the wrong PR, unsupported citations, missing trials and inconsistent provider totals", () => {
  for (const change of [
    d => d.candidate.attempts[0].tools[1].args.pr++,
    d => { d.candidate.attempts[0].answer = "BLOCK 1760"; },
    d => d.candidate.attempts.pop(),
    d => d.base.attempts[0].callUsage[1].cacheRead++,
    d => d.totals.base.tokens++,
  ]) {
    const data = readBundle(followUp);
    change(data);
    assert.throws(() => verify(data), assert.AssertionError);
  }
});
