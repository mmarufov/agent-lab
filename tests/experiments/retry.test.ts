import { expect, test } from "vitest";
import { attemptSchema, type Attempt } from "../../packages/contracts/src/experiment";
import { compareRuns } from "../../packages/runner/src/compare";
import { processTrace, seal, verifyTrace } from "../../packages/runner/src/trace";
import { renderReport } from "../../packages/report/src";
import { pair } from "./reliability.fixture";

function usage(input: number) {
  return { input, cacheRead: 3, output: 7, cacheWrite: 0, totalTokens: input + 10 };
}

function fixture() {
  const [base, candidate] = pair(["V"], ["V"]);
  const a = candidate.attempts[0];
  const source = candidate.manifest.cases[0].source;
  const tools = (content: string) => [
    {
      id: "scan",
      name: "attachment",
      args: { file: "evidence" },
      result: content,
      sent: content,
      error: false,
    },
    {
      id: "start",
      name: "attachment",
      args: { file: "target" },
      result: "old",
      sent: "old",
      error: false,
    },
  ];
  a.tools = tools(source);
  a.events = ["context scan", "context start", "assistant stop", "settled"];
  a.usage = { ...usage(20), cacheRead: 6, output: 14, totalTokens: 40 };
  a.retry = {
    target: "target",
    reason: "unchanged",
    first: {
      calls: 1,
      events: [...a.events],
      usage: usage(7),
      tools: tools("shortened"),
      answer: "old",
      providerAnswer: "<script>hostile()</script>",
    },
    lastUsage: usage(13),
  };
  return {
    a,
    base,
    candidate,
    check: (provider = true) => verifyTrace(attemptSchema.parse(a), a.grade!, source, provider),
  };
}

test("a retry is one graded result with two complete, independently billed sessions", () => {
  const { a, base, candidate, check } = fixture();
  check();
  const { evidence, ...item } = attemptSchema.parse(a);
  candidate.attempts[0] = seal(item, candidate.manifest);
  expect(candidate.attempts[0].evidence).not.toBe(evidence);
  const comparison = compareRuns(base, candidate);
  expect(comparison.totals.candidate).toMatchObject({
    attempts: 1,
    verified: 1,
    calls: 2,
    tools: 0,
    tokens: 40,
    perVerified: 40,
  });
  const page = renderReport(comparison);
  expect(page).toContain('Candidate retries (1)</strong><a href="#trial-0">case-0 · 1</a>');
  expect(page).toContain(
    "1 of 1 verified after retry. Second calls used 23 tokens, included in the total.",
  );
  expect(page).toContain("Retried once");
  expect(page).toContain("Retried after an unchanged file");
  expect(page).toContain("17 tokens · Second call · 23 tokens");
  expect(page).not.toContain("<script>hostile()");
});

test("a process cannot claim provider retry evidence", () => {
  const { a, check } = fixture();
  expect(() => check(false)).toThrow();
  const final = { type: "final", answer: a.answer, usage: a.usage, calls: 2, retry: a.retry };
  expect(() => processTrace(JSON.stringify(final))).toThrow();
});

const corruptions: [string, (a: Attempt, r: NonNullable<Attempt["retry"]>) => void][] = [
  [
    "skipped billing",
    (a, r) => {
      a.usage = r.lastUsage;
    },
  ],
  [
    "misassigned input",
    (a) => {
      a.usage!.input++;
      a.usage!.cacheRead--;
    },
  ],
  [
    "zero usage",
    (a, r) => {
      a.usage = r.lastUsage;
      r.first.usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0 };
    },
  ],
  [
    "omitted call",
    (a) => {
      a.calls = 1;
    },
  ],
  [
    "missing usage",
    (a) => {
      a.usage = null;
    },
  ],
  [
    "different first outcome",
    (_, r) => {
      r.first.answer = "already fixed";
    },
  ],
  [
    "different target",
    (_, r) => {
      r.target = "extra";
    },
  ],
  [
    "different reference path",
    (_, r) => {
      r.first.tools[0].args.file = "elsewhere";
    },
  ],
  [
    "unchanged context",
    (a, r) => {
      r.first.tools = a.tools;
    },
  ],
  [
    "unconfirmed input",
    (_, r) => {
      r.first.tools[0].sent = null;
    },
  ],
  [
    "malformed map",
    (_, r) => {
      r.first.tools[0].args.sourceLines = [1];
    },
  ],
  [
    "incomplete first",
    (_, r) => {
      r.first.events.pop();
    },
  ],
  [
    "first truncated",
    (_, r) => {
      r.first.events[2] = "assistant length";
    },
  ],
  [
    "last truncated",
    (a) => {
      a.events[2] = "assistant length";
    },
  ],
  [
    "hidden extra generation",
    (_, r) => {
      r.first.events.splice(2, 0, "assistant stop");
    },
  ],
  [
    "evidence only visible in first",
    (a, r) => {
      [r.first.tools, a.tools] = [a.tools, r.first.tools];
    },
  ],
];
test.each(corruptions)("rejects retry evidence with %s", (_, mutate) => {
  const { a, check } = fixture();
  mutate(a, a.retry!);
  expect(() => check()).toThrow();
});
