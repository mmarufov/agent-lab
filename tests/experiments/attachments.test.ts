import { expect, test } from "vitest";
import { compareRuns } from "../../packages/runner/src/compare";
import { seal, verifyTrace } from "../../packages/runner/src/trace";
import { renderReport } from "../../packages/report/src/index";
import { pair } from "./reliability.fixture";

function fixture() {
  const [base, candidate] = pair(["V"], ["V"]);
  const attempt = base.attempts[0];
  const file = attempt.tools[0];
  file.name = "attachment";
  file.args = { file: "input.txt" };
  attempt.calls = 1;
  attempt.events = ["context scan", "assistant stop", "settled"];
  const check = (provider = true) =>
    verifyTrace(attempt, attempt.grade!, base.manifest.cases[0].source, provider);
  return { base, candidate, attempt, file, check };
}

test("preloaded evidence is distinct from a tool named attachment", () => {
  const { base, candidate, file } = fixture();
  candidate.attempts[0].tools[0].name = file.name;
  for (const run of [base, candidate]) {
    const { evidence, ...record } = run.attempts[0];
    run.attempts[0] = seal(record, run.manifest);
    expect(run.attempts[0].evidence).not.toBe(evidence);
  }
  const result = compareRuns(base, candidate);
  expect(result.totals.base.tools).toBe(0);
  expect(result.totals.candidate.tools).toBe(1);
  const html = renderReport(result);
  expect(html).toContain("0 tool calls · 1 attached file");
  expect(html).toContain("Verifier-linked evidence 1 · Line 1");
  expect(html).toContain("Attachment · scan");
  expect(html).toContain("<strong>Attached file</strong>");
  expect(html).toContain("Tool result · attachment · scan");
});

test("only ordered initial provider context is allowed", () => {
  const { attempt, file, check } = fixture();
  expect(() => check(false)).toThrow();
  attempt.tools.push({ ...file, id: "second" });
  attempt.events.unshift("context second");
  expect(() => check()).toThrow();
  attempt.events = ["context scan", "context second", "assistant toolUse", "assistant stop", "settled"];
  attempt.calls = 2;
  expect(() => check()).toThrow(/no result/);
  attempt.events = ["context scan", "assistant toolUse", "context second", "assistant stop", "settled"];
  expect(() => check()).toThrow();
  attempt.events = ["context scan", "assistant toolUse", "tool second", "assistant stop", "settled"];
  check();
  attempt.events.splice(1, 2, "context second");
  attempt.calls = 1;
  check();
});

test.each([
  { name: "read" }, { args: {} }, { args: { file: " " } }, { error: true },
  { result: " " }, { sent: "" }, { sent: null },
])("rejects invalid attachments even if uncited %j", change => {
  const { attempt, file, check } = fixture();
  attempt.grade!.citations = false;
  attempt.grade!.refs = [];
  Object.assign(file, change);
  expect(() => check()).toThrow();
});

test.each(["result", "sent"] as const)("requires the exact source row in %s", key => {
  const { file, check } = fixture();
  file[key] += " extra";
  expect(() => check()).toThrow(/Unsubstantiated/);
});

function mappedFile(text: string, map: unknown) {
  const f = fixture();
  f.base.manifest.cases[0].source = "L0001 confirmed 0\nL0002 omitted\nL0003 confirmed 0\nL0004 ";
  f.file.result = f.file.sent = text;
  f.file.args.sourceLines = map;
  return f;
}

test.each(["", "\n"])("mapped text preserves rows with optional final LF %j", ending => {
  const { check, attempt } = mappedFile("confirmed 0\n# omitted\nconfirmed 0" + ending, [1, null, 3]);
  check();
  attempt.grade!.refs[0].line = 3;
  check();
  attempt.grade!.refs[0].quote = "wrong";
  expect(() => check()).toThrow(/Unsubstantiated/);
});

test("exactly one trailing LF is removed when mapping blank rows", () => {
  const { check, file } = mappedFile("confirmed 0\n\n", [1, 4]);
  check();
  file.args.sourceLines = [1];
  expect(() => check()).toThrow();
});

test("a notice or an identical row elsewhere cannot support a missing line", () => {
  const { check } = mappedFile("L0001 confirmed 0\nconfirmed 0", [null, 3]);
  expect(() => check()).toThrow(/Unsubstantiated/);
});

test.each([
  null, "1,3", [], [1], [1, 3, null], [null, null], [1, 1], [3, 1],
  [0, 3], [-1, 3], [1.5, 3], ["1", 3], [1, 5], [1, 2],
].map(map => ({ map })))("rejects malformed or inaccurate maps even without references %j", ({ map }) => {
  const { check, attempt } = mappedFile("confirmed 0\nconfirmed 0", map);
  attempt.grade!.refs = [];
  attempt.grade!.citations = false;
  expect(() => check()).toThrow();
});

test("mapped text must exactly match the captured request and the source", () => {
  const { check, file } = mappedFile("confirmed 0", [1]);
  file.sent += "\n";
  expect(() => check()).toThrow();
  file.result = file.sent = "confirmed 0 ";
  expect(() => check()).toThrow();
});

test("ordinary tool arguments cannot opt into mapped attachment checks", () => {
  const { check, attempt, file } = mappedFile("confirmed 0", [1]);
  attempt.events = ["assistant toolUse", "tool scan", "assistant stop", "settled"];
  attempt.calls = 2;
  expect(() => check()).toThrow(/Unsubstantiated/);
  file.result = file.sent = "L0001 confirmed 0";
  check();
});

test.each(["", "\r\n"])("CRLF works for mapped and ordinary citations with ending %j", ending => {
  const mapped = mappedFile("confirmed 0\r\n# omitted\r\nconfirmed 0" + ending, [1, null, 3]);
  const source = mapped.base.manifest.cases[0];
  source.source = source.source.replaceAll("\n", "\r\n") + ending;
  mapped.attempt.grade!.refs[0].line = 3;
  expect(mapped.check).not.toThrow();

  const { check, file, base } = fixture();
  const text = "L0001 confirmed 0\rmore\r\nL0002 data" + ending;
  base.manifest.cases[0].source = text;
  file.sent = file.result = text;
  expect(check).not.toThrow();
  file.sent = file.result = text.replace("0\rmore", "0more");
  expect(check).toThrow(/citation/);
});
