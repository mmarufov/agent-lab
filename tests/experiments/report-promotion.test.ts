import { expect, test } from "vitest";
import { renderReport } from "../../packages/report/src/index";
import { compareRuns } from "../../packages/runner/src/compare";
import { seal } from "../../packages/runner/src/trace";
import { reportComparison } from "./report.fixture";
import { pair } from "./reliability.fixture";

// Synthetic provider traces only. Exercise the gap between a raw score
// and the policy for moving the local baseline.
function comparison(before: string[], after: string[], time = 100) {
  const arms = pair(before, after, { tokens: 50, time });
  for (const run of arms) delete run.manifest.objective;
  const result = reportComparison(arms);
  expect(result.verdict).toBe("ship");
  return result;
}

test("promotion eligibility preserves the comparison payload without claiming deployment", () => {
  const c = comparison(["VV", "VV"], ["VV", "VV"]);
  const page = renderReport(c);
  expect(page).toContain('<h1 class="good">Measured improvement</h1>');
  expect(page).toContain("Eligible for the next local baseline");
  expect(page).toContain("This comparison does not change version history.");
  expect(page).not.toMatch(/Saved v|agent-lab review|agent-lab select/);
  expect(page).toContain("Total tokens -50%");
  expect(page).toContain("Review before deployment");
  const data = page.match(/data:application\/json;base64,([^"]+)/)?.[1];
  expect(JSON.parse(Buffer.from(data!, "base64").toString())).toEqual(c);
});

test("only an accepted iteration presents the saved baseline and its next steps", () => {
  const c = reportComparison(pair(["WWV", "WWV", "WWV"], ["WVV", "VVV", "VVV"]));
  const standalone = renderReport(c);
  expect(standalone).toContain("8/9 passed · 1 carried over · 0 new failures");
  expect(standalone).not.toContain("Saved v");
  const page = renderReport(c, false, { previous: "v1", current: "v3" });
  expect(page).toContain('class="good">Saved v3 as the local baseline');
  expect(page).toContain("5 more verified trials");
  expect(page).toContain("3 → 8 of 9 verified · 0 lost");
  expect(page).toContain("Release checks still block deployment");
  expect(page).toContain("8/9 passed · 1 carried over · 0 new failures");
  expect(page).toContain('href="#trial-0">Inspect case-0 · Trial 1');
  expect(page).toContain("Your coding agent should wait for your choice");
  expect(page).toContain("<code>agent-lab review v3</code>");
  expect(page).toContain("Accept for review");
  expect(page).not.toContain("Accepted for review");
  expect(page).toContain("agent-lab review v3 --out draft");
  expect(page).toContain("--target FILE");
  expect(page.replace(/<\/?span>/g, "")).toContain("agent-lab iterate --split dev --continue-from v3");
  expect(page).toContain("agent-lab select v1");
  expect(page).toContain("--config FILE");
  expect(page).not.toMatch(/Eligible for the next|Default release checks passed/);
});

test("rejects unsafe or contradictory version context before generating commands", () => {
  const c = comparison(["VV", "VV"], ["VV", "VV"]);
  for (const current of ["v1", "v2 && echo unsafe", "<img src=x>"])
    expect(() => renderReport(c, false, { previous: "v1", current })).toThrow(/new local version/);
  const accepted = { previous: "v1", current: "v2" };
  expect(() => renderReport(c, true, accepted)).toThrow(/promoted local iteration/);
  expect(() => renderReport(comparison(["V", "V"], ["V", "V"]), false, accepted)).toThrow(
    /promoted local iteration/,
  );
  const page = renderReport(c, false, accepted);
  expect(page).toContain("Default release checks passed");
  expect(page).toContain("50% fewer tokens per verified result");
  expect(page).toContain("Your application is unchanged");
});

test("a lost repeat overrides a passing comparison and links directly to the loss", () => {
  const c = comparison(["VW", "VV"], ["WV", "VV"]);
  const page = renderReport(c);
  expect(page).toContain('<h1 class="bad">reject</h1>');
  expect(page).toContain("Lost verified answers in matched trials.");
  expect(page).toContain('href="#trial-0">Inspect case-0 · Trial 1');
  expect(page).toContain("Keep the current baseline");
  expect(page).toContain("0 carried over · 1 new failure");
  expect(page).not.toContain("agent-lab review");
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

test("a perfect candidate can pass every test and still fall short of automatic promotion", () => {
  const after = Array<string>(16).fill("VVV");
  const before = ["WVV", "VVW", ...after.slice(2)];
  const c = reportComparison(pair(before, after, { split: "dev" }));
  const original = JSON.stringify(c);
  const page = renderReport(c);
  expect(c.verdict).toBe("reject");
  expect(page).toContain('<h1 class="wait">2 more verified trials</h1>');
  expect(page).toContain("Candidate tests • PASS • 48/48 passed");
  expect(page).toContain("Automatic promotion rejected");
  expect(page).toContain("46/48");
  expect(page).toContain("A perfect score of 48/48 raises that count by only 4.35%");
  expect(page).toContain("20% relative gain");
  expect(page).not.toContain("Observed verified gain below 20%.");
  expect(page).toContain("Too little independent evidence");
  expect(page).toContain("<code>agent-lab verify-fix DEV_BUNDLE --case ID</code>");
  expect(page).toContain('href="#trial-0">case-0</a>');
  expect(page).not.toMatch(/Eligible for the next|Saved v|Default release checks passed/);
  const data = page.match(/data:application\/json;base64,([^"]+)/)?.[1];
  expect(Buffer.from(data!, "base64").toString()).toBe(original);
  expect(JSON.stringify(c)).toBe(original);
});

test("the maximum possible gain stays distinct from an observed partial repair", () => {
  const page = renderReport(reportComparison(pair(
    ["WVVVV", "WVVVV", "VVVVV"], ["WVVVV", "VVVVV", "VVVVV"], { split: "dev" },
  )));
  expect(page).toContain("14/15 passed • 1 failed");
  expect(page).toContain("Relative gain in verified answers<strong>+7.69%");
  expect(page).toContain("A perfect score of 15/15 raises that count by only 15.38%");
  expect(page).toContain('href="#trial-5">case-1</a>');
  expect(page).toContain("agent-lab verify-fix");
});

test("tied verification counts do not imply a gain or suggest a repair", () => {
  const tied = ["VVV", "VVV"];
  const page = renderReport(reportComparison(pair(tied, tied, { split: "dev" })));
  expect(page).toContain('<h1 class="wait">Verified counts tied</h1>');
  expect(page).toContain("The baseline already verified all 6 trials.");
  expect(page).toContain("Automatic promotion rejected");
  expect(page).not.toMatch(/more verified trials|verify-fix|Eligible for the next|Measured improvement/);
});

test("only paired development gains suggest checking a specific repair", () => {
  for (const options of [{ split: "final" }, { split: "dev", unpaired: true }]) {
    const page = renderReport(reportComparison(pair(["WVVV", "VVVV"], ["VVVV", "VVVV"], options)));
    expect(page).toContain('<h1 class="wait">1 more verified trial</h1>');
    expect(page).not.toContain("verify-fix");
  }
  const boundary = renderReport(reportComparison(pair()));
  expect(boundary).toContain("Eligible for the next local baseline");
  expect(boundary).not.toContain("Automatic promotion rejected");
});

test("a high baseline never hides a lost trial or a budget overrun", () => {
  for (const [after, options, reason] of [
    [["VVVV", "VVVW"], {}, "Lost verified answers in matched trials."],
    [["VVVV", "VVVV"], { tokens: 111 }, "Total tokens exceeded the 10% increase limit."],
    [["VVVV", "VVVV"], { time: 111 }, "Total time exceeded the 10% increase limit."],
  ] as const) {
    const page = renderReport(reportComparison(pair(["WVVV", "VVVV"], [...after], { split: "dev", ...options })));
    expect(page).toContain('<h1 class="bad">reject</h1>');
    expect(page).toContain(reason);
    expect(page).not.toMatch(/verify-fix|Verified counts tied|more verified trial/);
  }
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

test("only completed and labeled pairs contribute to the score, including for version 1 downloads", () => {
  for (const withScore of [false, true]) {
    const outcomes = [withScore ? "WV" : "WW"];
    const arms = pair(outcomes, outcomes, { measurement: "instrumented", split: "dev" });
    for (const run of arms) {
      run.attempts = run.attempts.map(({ evidence, ...row }) => {
        expect(evidence).toBeTruthy();
        if (!row.verified)
          row.grade!.checks.push({ name: "labeled", pass: false, detail: "Probe only" });
        return seal(row, run.manifest);
      });
    }
    for (const policy of [1, 2] as const) {
      const comparison = compareRuns(...arms, policy);
      const page = renderReport(comparison);
      if (policy === 1) expect(page).toContain("Recorded verdict (policy 1)");
      const data = page.match(/data:application\/json;base64,([^"]+)/)?.[1];
      expect(JSON.parse(Buffer.from(data!, "base64").toString())).toEqual(comparison);
      expect(page).toContain("Pairs collected<strong>2 / 2</strong>");
      expect(page).toContain("Pairs scored<strong>" + Number(withScore) + " / 2</strong>");
      expect(page).not.toContain("2 ties");
      if (withScore) {
        expect(page).toContain("0 wins · 1 ties · 0 losses");
        expect(page).toContain("Verified / scored pairs</th><td>1 / 1</td><td>1 / 1</td>");
      } else {
        expect(page).toContain("No scored pairs");
        expect(page).not.toMatch(/\d+ ties|0 → 0|0 \/ 2<\/strong><br>/);
        expect(page).toContain("Verified / scored pairs</th><td>No score</td><td>No score</td>");
      }
    }
  }
});
