import { createHash } from "node:crypto";
import { expect, test } from "vitest";
import { summary } from "../../packages/cli/src/verify-fix";
import { renderFix } from "../../packages/report/src/fix";
import { verifyFix } from "../../packages/runner/src/fix";
import { hash } from "../../packages/runner/src/trace";
import { pair } from "./reliability.fixture";
import { hostile, reportComparison } from "./report.fixture";

// Synthetic, paired traces. A target can be repaired while an unrelated
// failure persists and the reliability threshold remains out of reach.
function development(tokens: number | null = 104, control = "VVVV") {
  return reportComparison(pair(
    ["WVVV", "VVVV", "VVVV", "WVVV"], ["VVVV", control, "VVVV", "WVVV"],
    { split: "dev", tokens, time: 97 },
  ));
}

function validation(before = ["VV", "VV"], after = ["VV", "VV"]) {
  const runs = pair(before, after, { tokens: 92, time: 108 });
  for (const { manifest, attempts } of runs) {
    manifest.id += "-fresh";
    manifest.series!.base += "-fresh";
    manifest.series!.candidate += "-fresh";
    for (const c of manifest.cases) {
      c.source += " fresh";
      c.sourceHash = hash(c.source);
      for (const a of attempts.filter((a) => a.caseId === c.id)) {
        a.caseId += "-fresh";
        a.tools[0].result = a.tools[0].sent = c.source;
        if (a.verified) a.answer = a.providerAnswer = c.source;
      }
      c.id += "-fresh";
      c.group += "-fresh";
    }
  }
  return reportComparison(runs);
}

test("renaming cases and converting line endings cannot make imported development inputs fresh", () => {
  function withSource(c: ReturnType<typeof reportComparison>, text: string) {
    for (const { manifest, attempts } of [c.base, c.candidate]) {
      const row = manifest.cases[0];
      row.source = text;
      row.sourceHash = hash(text);
      for (const a of attempts.filter(a => a.caseId === row.id)) {
        a.tools[0].result = a.tools[0].sent = text;
        if (a.verified) a.answer = a.providerAnswer = text;
      }
    }
    return reportComparison([c.base, c.candidate]);
  }
  const dev = withSource(development(), "L0001 confirmed 0\nL0002 same");
  const final = withSource(validation(), "L0001 confirmed 0\r\nL0002 same");
  expect(() => verifyFix(dev, "case-0", [], final)).toThrow(/separate/);
});

test("separates the target, validation, costs, promotion and release", () => {
  const result = verifyFix(development(), "case-0", ["synthetic"], validation());
  const html = renderFix(result);
  const [dev, final] = html.split("<h2>Separate validation</h2>");
  expect(dev).toContain("Targeted fix · PASS");
  expect(dev).toContain("3/4 → 4/4 trials");
  expect(dev).toContain("Developer decision");
  expect(dev).toContain("15/16 passed");
  expect(dev).toContain("0 new failures · 1 carried over");
  expect(dev).toContain("14.29%");
  expect(dev).toContain("Promotion requires at least 20%");
  expect(dev).toContain("1,600 → 1,664");
  expect(dev).toContain("+4%");
  expect(dev).toContain("-3%");
  expect(final).toContain("4/4 passed");
  expect(final).toContain("400 → 368");
  expect(final).toContain("-8%");
  expect(final).toContain("+8%");
  for (const section of [dev, final]) {
    expect(section).toContain("<code>synthetic</code>");
    expect(section).toMatch(/Automatic promotion · <strong[^>]*>Rejected/);
    expect(section).toMatch(/Release · <strong[^>]*>FAIL/);
  }
  expect(html).toContain(result.development.comparison);
  expect(html).toContain(result.validation!.comparison);
  expect(html).not.toMatch(/L0001|L9000|confirmed|readFileSync|data:application/);
});

test("promotion eligibility does not waive a remaining failure or imply deployment", () => {
  const final = validation(["WWV", "WWV"], ["WVV", "VVV"]);
  const page = renderFix(verifyFix(development(), "case-0", [], final));
  const section = page.split("<h2>Separate validation</h2>")[1];
  expect(section).toContain("5/6 passed");
  expect(section).toContain("1 carried over");
  expect(section).toMatch(/Automatic promotion · <strong[^>]*>Eligible/);
  expect(section).toMatch(/Release · <strong[^>]*>FAIL/);
  expect(section).not.toMatch(/shipped|promoted|deployed/i);
});

test("replays a recorded example without soliciting approval or claiming validation", () => {
  const result = verifyFix(development(), "case-0", []);
  expect(result.needsDecision).toBe(true);
  const example = { title: "Example <tool>", description: "A repair & its controls." };
  const page = renderFix(result, true, example);
  expect(page).toContain("Example &lt;tool&gt; · Recorded example");
  expect(page).toContain("A repair &amp; its controls.");
  expect(renderFix(result, false, example)).not.toContain("A repair &amp; its controls.");
  expect(page).toContain("No live execution");
  expect(page).toContain("Development evidence only");
  expect(page).not.toMatch(/Developer decision|Prepare a patch|Separate validation/);
  expect(renderFix({ ...result, needsDecision: false })).not.toContain("Developer decision");
});

test("shows a lost control and excessive usage even when the target improves", () => {
  const page = renderFix(verifyFix(development(111, "WVVV"), "case-0", []));
  expect(page).toContain("Targeted fix · FAIL");
  expect(page).toContain("1 new failure · 1 carried over");
  expect(page).toContain("<code>case-1</code> · Trial 1 · Lost verified result");
  expect(page).toContain("Optional checks regressed in 1 trial.");
  expect(page).toContain("+11%");
  expect(page).toContain("exceeded the 10% token or elapsed time limit");
  expect(page).not.toContain("Developer decision");
});

test("unmatched checks and incomplete provider usage stay unknown", () => {
  const page = renderFix(verifyFix(development(null), "case-0", ["missing"]));
  expect(page).toContain("Targeted fix · UNKNOWN");
  expect(page).toContain("16 unmatched");
  expect(page).toContain("No trusted cost comparison available");
  expect(page).toMatch(/Release · <strong[^>]*>UNKNOWN/);
  expect(page).not.toContain("Developer decision");
  expect(page).toContain("1,600 → 1,552");
  expect(page).toContain("-3%");
  expect(page).toMatch(/Tokens<\/th><td colspan="2" class="unknown">Unknown/);
});

test("a local function has observed timing even without provider usage", () => {
  const data = reportComparison(pair(["W", "V"], ["V", "V"],
    { split: "dev", measurement: "instrumented", tokens: null, time: 105 }));
  const result = verifyFix(data, "case-0", []);
  expect(result.development).toMatchObject({ timeChange: 5, tokenChange: null, budget: "unknown" });
  expect(summary(result).join("\n")).toContain("Total tokens unknown • Time 200 → 210 ms (+5.00%)");
  expect(renderFix(result)).toContain("200 → 210");
});

test("missing trial timings never imply free execution", () => {
  const data = reportComparison(pair(["W"], ["V"], { split: "dev", time: 0 }));
  const result = verifyFix(data, "case-0", []);
  expect(result).toMatchObject({ status: "unknown",
    development: { timeChange: null, tokenChange: 0, budget: "unknown" } });
  expect(summary(result).join("\n")).toContain("Total tokens 100 → 100 (0.00%) • Time unknown");
});

test("escapes record text, checks credentials and permits only its hashed stylesheet", () => {
  const result = verifyFix(development(), "case-0", [hostile]);
  const page = renderFix({ ...result, target: hostile, problems: [hostile] });
  const style = page.match(/<style>([\s\S]+?)<\/style>/)![1];
  const digest = createHash("sha256").update(style).digest("base64");
  expect(page).toContain("default-src 'none'; style-src 'sha256-" + digest + "'");
  expect(page).toContain("&lt;script&gt;alert(1)&lt;/script&gt;&amp;\\u001b[31m\\u202e");
  expect(page).not.toMatch(/<script|<img|<form|<[^>]+ (?:href|src)=|\u202e|\u001b/);
  expect(() => renderFix({ ...result, target: "token=abcdefghijk" })).toThrow(/credential/);
});
