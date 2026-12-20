import { expect, test } from "vitest";
import { renderReport } from "../../packages/report/src/index";
import { compareRuns } from "../../packages/runner/src/compare";
import { hash, identity, seal } from "../../packages/runner/src/trace";
import { pair } from "./reliability.fixture";

// Synthetic provider traces only. Exercise the gap between a raw score
// and the policy for moving the local baseline.
function comparison(before: string[], after: string[], time = 100) {
  const arms = pair(before, after, { tokens: 50, time });
  for (const run of arms) {
    delete run.manifest.objective;
    run.manifest.adapter = hash("synthetic provider recorder");
    run.manifest.identity = identity(run.manifest);
    run.attempts = run.attempts.map(({ evidence, ...row }) => {
      expect(evidence).toBeTruthy();
      return seal(row, run.manifest);
    });
  }
  const result = compareRuns(...arms);
  expect(result.verdict).toBe("ship");
  return result;
}

test("promotion eligibility preserves the comparison payload without claiming deployment", () => {
  const c = comparison(["VV", "VV"], ["VV", "VV"]);
  const page = renderReport(c);
  expect(page).toContain('<h1 class="good">promote</h1>');
  expect(page).toContain("Eligible for the next local baseline");
  expect(page).toContain("Total tokens -50%");
  expect(page).toContain("Review before deployment");
  const data = page.match(/data:application\/json;base64,([^"]+)/)?.[1];
  expect(JSON.parse(Buffer.from(data!, "base64").toString())).toEqual(c);
});

test("a lost repeat overrides a passing comparison and links directly to the loss", () => {
  const c = comparison(["VW", "VV"], ["WV", "VV"]);
  const page = renderReport(c);
  expect(page).toContain('<h1 class="bad">reject</h1>');
  expect(page).toContain("Lost verified answers in matched trials.");
  expect(page).toContain('href="#trial-0">Inspect case-0 · Trial 1');
  expect(page).toContain("Keep the current baseline");
  expect(page).not.toContain("At least 25% observed savings");
});

test("passing the score alone cannot hide inadequate replication or excess time", () => {
  const few = renderReport(comparison(["V", "V"], ["V", "V"]));
  expect(few).toContain('<h1 class="wait">hold</h1>');
  expect(few).toContain("2 task groups · 1 trial per case");
  const slow = renderReport(comparison(["VV", "VV"], ["VV", "VV"], 111));
  expect(slow).toContain('<h1 class="bad">reject</h1>');
  expect(slow).toContain("Total time exceeded the 10% increase limit");
  expect(slow).toContain("Total time +11%");
});

test("a tampered comparison cannot display a passing promotion", () => {
  const c = comparison(["VV", "VV"], ["VV", "VV"]);
  c.totals.candidate.tokens = 1;
  expect(() => renderReport(c)).toThrow(/does not match/);
});

test("missing expected answers do not present a failed smoke probe as incorrect", () => {
  const arms = pair(["W"], ["W"], { measurement: "instrumented", split: "dev" });
  for (const run of arms) {
    const { evidence, ...row } = run.attempts[0];
    expect(evidence).toBeTruthy();
    row.grade!.checks.push({ name: "labeled", pass: false, detail: "Probe only" });
    run.attempts[0] = seal(row, run.manifest);
  }
  const page = renderReport(compareRuns(...arms));
  expect(page).toContain('<h1 class="wait">hold</h1>');
  expect(page).toContain("Unscored probe");
  expect(page).not.toContain("Task incorrect");
  expect(page).toContain("Pairs collected");
});
