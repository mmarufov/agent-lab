import { describe, expect, it } from "vitest";
import { attemptSchema, comparisonSchema, type Attempt } from "../../packages/contracts/src/experiment";
import { verifyBundle } from "../../packages/runner/src/bundle";
import { compareRuns } from "../../packages/runner/src/compare";
import { identity, processTrace, seal, traceSchema, validateRun } from "../../packages/runner/src/trace";

import { pair } from "./reliability.fixture";

describe("reliability objective", () => {
  it("ships exact gain and budget boundaries even when savings are below 25%", () => {
    const result = compareRuns(...pair(undefined, undefined, { tokens: 110, time: 110 }));
    expect(comparisonSchema.parse(result)).toEqual(result);
    expect(result).toMatchObject({
      verdict: "ship",
      wins: 2,
      losses: 0,
      reliability: { gain: 20, interval: [100 / 6, 100 / 6], tokenChange: 10, timeChange: 10 },
    });
    expect(result.savings).toBeCloseTo(100 / 12);
    expect(result.interval).toEqual([result.savings, result.savings]);
  });

  it("measures a drop in unsupported answers and lower costs", () => {
    const c = compareRuns(...pair(["VUU", "VUU"], ["VVU", "VVU"], { tokens: 75, time: 90 }));
    expect(c.verdict).toBe("ship");
    expect(c.reliability).toMatchObject({ gain: 100, tokenChange: -25, timeChange: -10 });
  });

  it.each([
    ["VVVVC", "VVVVC", "reject"],
    ["VVVVVVC", "VVVVVVV", "reject"],
    ["VVVVV", "VVVVC", "reject"],
    ["CCCCC", "VVVVV", "inconclusive"],
  ])("requires a positive baseline and a 20% gain (%s to %s)", (a, b, verdict) => {
    const c = compareRuns(...pair([a, a], [b, b]));
    expect(c.verdict).toBe(verdict);
    if (a === "CCCCC") {
      expect(c.reliability).toMatchObject({ gain: null, interval: [100, 100] });
      expect(c.savings).toBeNull();
    }
  });

  it.each([
    ["VCCC", "CVVV", "Lost verified"],
    ["VCCC", "VVVW", "Fewer correct"],
    ["VUUC", "VVVU", "New unsupported"],
    ["VUCC", "VUVV", "Unsupported answers must decrease"],
    ["VCCC", "VVVU", "Unsupported answers must decrease"],
  ])("blocks a gain hiding harm (%s to %s)", (a, b, warning) => {
    const c = compareRuns(...pair([a, a], [b, b]));
    expect(c.verdict).toBe("trade-off");
    expect(c.reasons.join(" ")).toContain(warning);
    expect(c.regressions).toHaveLength(0);
  });

  it("shows task-level regressions even when overall verification improves", () => {
    const c = compareRuns(...pair(["VCC", "CCC"], ["CCC", "VVV"]));
    expect(c).toMatchObject({ verdict: "trade-off", regressions: ["case-0"] });
  });

  it.each([
    [{ tokens: 111 }, "trade-off"],
    [{ time: 111 }, "trade-off"],
    [{ tokens: 0 }, "inconclusive"],
    [{ time: 0 }, "inconclusive"],
    [{ tokens: null }, "inconclusive"],
    [{ split: "dev" }, "inconclusive"],
    [{ unpaired: true }, "inconclusive"],
    [{ measurement: "instrumented" }, "inconclusive"],
    [{ measurement: "fixture" }, "illustrative"],
  ] as const)("enforces budget and provenance %j", (options, verdict) => {
    const c = compareRuns(...pair(undefined, undefined, options));
    expect(c.verdict).toBe(verdict);
    expect(c.reliability?.gain).toBe(20);
  });

  it("resamples whole groups, not individual tasks or repeated trials", () => {
    const a = Array<string>(8).fill("VCCC");
    const b = [...Array<string>(4).fill("VVVV"), ...Array<string>(4).fill("VCCC")];
    const groups = ["a", "a", "a", "a", "b", "b", "b", "b"];
    const clustered = compareRuns(...pair(a, b, { groups }));
    expect(clustered.reliability?.interval).toEqual([0, 75]);
    expect(clustered.verdict).toBe("inconclusive");
    expect(compareRuns(...pair(a, b)).verdict).toBe("ship");
    const single = compareRuns(...pair(a, b, { groups: groups.fill("a") }));
    expect(single.reliability?.interval).toBeNull();
    expect(single.verdict).toBe("inconclusive");
  });

  it.each(["error", "interrupted", "timeout", "missing"] as const)(
    "does not infer gain from incomplete evidence (%s)",
    (status) => {
      const [base, candidate] = pair();
      const { evidence, ...row } = candidate.attempts.pop()!;
      expect(evidence).toHaveLength(64);
      if (status !== "missing")
        candidate.attempts.push(
          seal(
            {
              ...row,
              status,
              grade: null,
              verified: false,
              error: status,
            },
            candidate.manifest,
          ),
        );
      expect(compareRuns(base, candidate)).toMatchObject({
        verdict: "inconclusive",
        reliability: { gain: null, interval: null, tokenChange: null, timeChange: null },
      });
    },
  );

  it("binds the objective without changing old receipts", () => {
    expect(verifyBundle("packages/cli/demo")).not.toHaveProperty("reliability");
    const [base, candidate] = pair();
    delete candidate.manifest.objective;
    expect(() => validateRun(candidate)).toThrow(/manifest/);
    candidate.manifest.identity = identity(candidate.manifest);
    candidate.attempts = [];
    expect(() => compareRuns(base, candidate)).toThrow(/matched/);
  });
});

describe("provider answers", () => {
  it("preserves exact original text and includes it in replay validation", () => {
    const [, candidate] = pair();
    const row = candidate.attempts[5];
    expect(row.providerAnswer).toBe("  L9000 confirmed 0\n");
    row.providerAnswer = row.answer;
    expect(() => validateRun(candidate)).toThrow(/Corrupt/);
  });

  it("forbids process guests from asserting provider answers or exposure", () => {
    const final = { type: "final", answer: "shown", calls: 1, usage: null };
    expect(() => processTrace(JSON.stringify({ ...final, providerAnswer: "raw" }))).toThrow();
    const tool = { type: "tool", id: "x", name: "read", args: {}, error: false, result: "", sent: "" };
    expect(() => processTrace(JSON.stringify(tool) + "\n" + JSON.stringify(final))).toThrow();
    const trace = processTrace(JSON.stringify(final));
    expect(trace).not.toHaveProperty("providerAnswer");
    expect(traceSchema.parse({ ...trace, providerAnswer: "raw \n" }).providerAnswer).toBe("raw \n");
  });

  it("rejects resealed synthetic claims of provider answers", () => {
    const [run] = pair(undefined, undefined, { measurement: "fixture" });
    const { evidence, ...fields } = run.attempts[0];
    expect(evidence).toHaveLength(64);
    const row: Omit<Attempt, "evidence"> = { ...fields, providerAnswer: "fake" };
    run.attempts[0] = seal(attemptSchema.omit({ evidence: true }).parse(row), run.manifest);
    expect(() => validateRun(run)).toThrow(/trusted recorder/);
  });
});
