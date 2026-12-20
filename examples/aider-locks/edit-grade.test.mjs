import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { grade } from "./edit-grade.mjs";

const source = `L0001 # Inventory: beta, ghost, alpha
L0002 version = 1
L0003 [[package]]
L0004 name = "alpha"
L0005 version = "1.00"
L0006 dependencies = [{ name = "ghost" }]
L0007 sdist = { url = "alpha.zip" }
L0008 wheels = [
L0009     { url = "ghost-2.whl" },
L0010 ]
L0011\x20
L0012 [[package]]
L0013 name = "beta"
L0014 version = "2+local"
L0015 wheels = []
L0016 [package.metadata]
L0017 wheels = []
L0018 [[package]]
L0019 name = "other"
L0020 version = "1.00"
`;
const labels = [
  { name: "beta", version: "2+local", nameLine: 13, versionLine: 14 },
  { name: "ghost", version: null, nameLine: null, versionLine: null },
  { name: "alpha", version: "1.00", nameLine: 4, versionLine: 5 },
];
const answer = "# Runtime constraints\nbeta==2+local\nghost==0.0.0\nalpha==1.00\n";
const before = "# Runtime constraints\nbeta==0.0.0\nghost==0.0.0\nalpha==0.0.0\n";
const full = Array.from({ length: 19 }, (_, i) => i + 2);
const short = [2, 3, 4, 5, 6, null, 11, 12, 13, 14, null, 16, 17, 18, 19, 20];
const row = (n) => n === null ? "# [download records omitted]" : source.split("\n")[n - 1].slice(6);
const attach = (id, args, sent) => ({
  id, args, name: "attachment", result: sent, sent, error: false,
});
const lock = (sourceLines) =>
  attach("lock", { file: "uv.lock", sourceLines }, sourceLines.map(row).join("\n") + "\n");
const pins = attach("before", { file: "constraints.txt" }, before);
const input = { source, labels, answer, tools: [lock(short), pins] };
const run = (changes) => grade({ ...input, ...changes });

test("stdin and API accept exactly the same disk file with full or compact evidence", () => {
  const result = JSON.parse(execFileSync(process.execPath, [
    fileURLToPath(new URL("./edit-grade.mjs", import.meta.url)),
  ], { input: JSON.stringify(input) }));
  assert.deepEqual(result, run());
  assert.deepEqual(result, run({ tools: [lock(full), pins] }));
  assert.ok(result.format && result.correct && result.citations && !result.unsupported);
  assert.deepEqual(result.refs, [13, 14, 4, 5].map((line) => ({
    line, quote: row(line), toolId: "lock",
  })));
});

test("three present targets require three exact changes", () => {
  const updated = {
    source: source.replace("ghost", "other"),
    labels: [labels[0], { name: "other", version: "1.00", nameLine: 19, versionLine: 20 }, labels[2]],
    answer: answer.replace("ghost==0.0.0", "other==1.00"),
    tools: [lock(short), attach("before", pins.args, before.replace("ghost", "other"))],
  };
  assert.equal(run(updated).refs.length, 6);
  assert.equal(run({ ...updated, answer: answer.replace("ghost", "other") }).correct, false);
});

test("unchanged file abstains, invented or inexact pins are unsupported", () => {
  const unchanged = run({ answer: before });
  assert.ok(unchanged.abstained && !unchanged.correct && !unchanged.unsupported);
  for (const edited of [
    answer.replace("0.0.0", "2"), answer.replace("1.00", "1.0"),
    answer.replace("2+local", "0.0.0"),
  ]) {
    const g = run({ answer: edited });
    assert.ok(g.format && !g.correct && !g.citations && g.unsupported && !g.abstained);
  }
});

test("no repairs to a broken, reordered, fenced or padded file", () => {
  for (const edited of [
    "", answer.trim(), answer + "\n", answer.replaceAll("\n", "\r\n"),
    answer.replace("Runtime", "runtime"), answer.replace("beta", "Beta"),
    answer.replace("1.00", ""), answer.replace("1.00", "1.00 # comment"),
    answer.replace("beta==2+local\nghost==0.0.0", "ghost==0.0.0\nbeta==2+local"),
    answer + "extra==1\n", "```\n" + answer + "```\n",
  ]) {
    const g = run({ answer: edited });
    assert.ok(!g.format && !g.correct && !g.citations && g.unsupported);
  }
});

test("require an exact source map, intact attachments and faithful projections", () => {
  const t = lock(short);
  const invalid = [
    [], [t], [pins, t], [t, pins, pins], [t, { ...pins, error: true }],
    [t, { ...pins, sent: null }], [t, { ...pins, result: answer }],
    [t, attach("before", pins.args, answer)],
    [{ ...t, name: "read" }, pins], [{ ...t, sent: null }, pins],
    [{ ...t, result: lock(full).sent }, pins],
    [{ ...t, args: { file: "uv.lock" } }, pins],
    [{ ...t, args: lock(full).args }, pins],
  ];
  for (const sent of [t.sent.trimEnd(), t.sent.replace("beta", "gamma"),
    t.sent.replace("# [download records omitted]", "# omit"), source]) {
    invalid.push([attach("lock", t.args, sent), pins]);
  }
  for (const map of [
    [1, ...short], [...short, null], short.with(5, 7), short.toReversed(),
    short.with(6, null), short.with(8, 4), short.with(12, null),
    ...short.map((_, i) => short.toSpliced(i, 1)),
  ]) invalid.push([lock(map), pins]);
  for (const tools of invalid) {
    const g = run({ tools });
    assert.ok(g.correct && !g.citations && g.unsupported);
    assert.deepEqual(g.refs, []);
  }
});

test("contradictory labels and malformed numbered sources fail closed", () => {
  for (const changes of [
    { source: source.replace("L0002", "L0001") },
    { source: source.replace('name = "other"', 'name = "ghost"') },
    { source: source.replace("L0003 [[package]]", "L0003 # fake") },
    { labels: labels.toReversed() },
    { labels: labels.with(2, { ...labels[2], versionLine: 20 }) },
    { labels: labels.with(1, { ...labels[1], nameLine: 6 }) },
    { labels: labels.with(0, { ...labels[0], version: "2" }) },
  ]) assert.throws(() => run(changes));
});
