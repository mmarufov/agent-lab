import { createHash } from "node:crypto";
import { expect, test } from "vitest";
import { renderHistory } from "../../packages/report/src/history";
import { reportComparison, reportHistory } from "./report.fixture";
import { pair } from "./reliability.fixture";

const time = "2026-01-01T00:00:00Z";
const snapshot = (arms = pair()) => reportHistory(reportComparison(arms));

test("offers actions for the current accepted baseline alongside outstanding failures", () => {
  const data = snapshot(pair(["WWV", "WWV", "WWV"], ["WVV", "VVV", "VVV"]));
  const page = renderHistory(data);
  expect(page).toContain("Current baseline · v2");
  expect(page).toContain("3 → 8 of 9 verified");
  expect(page).toContain("1 trial still unverified");
  expect(page).toContain("Release checks require every trial to pass");
  expect(page).toContain("agent-lab review v2 --out draft");
  expect(page).toContain("agent-lab select v1");
  expect(page.replace(/<\/?span>/g, "")).toContain("agent-lab iterate --split dev --continue-from v2");
  data.pending = "next";
  const pending = renderHistory(data);
  expect(pending).toContain("Resolve the pending iteration");
  expect(pending).not.toMatch(/agent-lab review|agent-lab select v1/);
  data.pending = null;
  const [later] = snapshot(pair(["VV", "VV"], ["WV", "VV"], { split: "dev" })).iterations;
  data.iterations.push({ ...later, parent: "v2" });
  const continued = renderHistory(data);
  expect(continued).toContain("Current baseline · v2");
  expect(continued).not.toContain("Choose what happens next");
});

test("keeps the accepted version and measured comparison visible after rollback", () => {
  const data = snapshot();
  expect(data.current).toBe("v2");
  data.current = "v1";
  data.selections.push({ time, previous: "v2", version: "v1" });
  const page = renderHistory(data);
  expect(page).toContain("Current baseline · v1");
  expect(page).toContain("Rolled back from v2 to v1");
  expect(page).toContain('href="#run-0">Saved from v1');
  expect(page).toContain("Saved v2");
  expect(page).not.toContain("agent-lab review v2");
  expect(page).toContain("10 / 12</td><td>12 / 12");
  expect(page).toContain("Relative gain in verified answers <strong>20%");
  expect(page).toContain("2 task groups · 6 trials per case");
});

test("explains a rejection and targets the failed run and case for inspection", () => {
  const data = snapshot(pair(["VV", "VV"], ["WV", "VV"], { split: "dev" }));
  const { base, candidate } = data.iterations[0];
  const page = renderHistory(data);
  expect(page).toContain("Rejected");
  expect(page).toContain("Fewer verified results on case-0.");
  expect(page).toContain("case-0 · Trial 1");
  expect(page).toContain("agent-lab inspect " + candidate + " --case case-0");
  expect(page).toContain("agent-lab report " + base + " " + candidate);
  expect(page).toContain("agent-lab restore " + candidate);
  expect(page).not.toContain("Saved v2");
  expect(page).not.toContain("agent-lab review");
});

test("labels held fixture data and missing usage without estimating gains", () => {
  const page = renderHistory(
    snapshot(pair(undefined, undefined, { measurement: "fixture", tokens: null })),
  );
  expect(page).toContain("Held");
  expect(page).toContain("Synthetic fixture");
  expect(page).toContain("Unknown");
  expect(page).not.toContain("Relative gain in verified answers");
});

test("distinguishes an empty history and stopped work from a scored decision", () => {
  expect(
    renderHistory({ current: null, iterations: [], versions: [], selections: [], pending: null }),
  ).toContain("No saved iterations");
  const data = snapshot(pair(["VV"], ["WV"], { split: "dev" }));
  const i = data.iterations[0];
  i.status = "pending";
  i.completed = 2;
  delete i.decision;
  data.pending = i.base;
  const pending = renderHistory(data);
  expect(pending).toContain("--split dev --resume " + i.base);
  expect(pending).toContain("2 / 4 attempts recorded");
  expect(pending).not.toContain("<table");
  i.maxTokens = 100;
  i.spendUnknown = true;
  const blocked = renderHistory(data);
  expect(blocked).toContain("agent-lab abandon " + i.base);
  expect(blocked).not.toContain("--resume");
  data.pending = null;
  i.status = "abandoned";
  const stopped = renderHistory(data);
  expect(stopped).toContain("Regression observed");
  expect(stopped).not.toContain("--resume");
});

test("blocks likely credentials, escapes record text and pins only the embedded stylesheet", () => {
  const data = snapshot();
  const i = data.iterations[0];
  i.hypothesis = "</p><script>alert(1)</script>&\u202e";
  i.decision!.reasons.push("<img src=x>");
  const page = renderHistory(data);
  expect(page).toContain("&lt;script&gt;alert(1)&lt;/script&gt;&amp;\\u202e");
  expect(page).toContain("&lt;img src=x&gt;");
  expect(page).not.toMatch(/<script|<img|https?:\/\//);
  const style = page.match(/<style>([\s\S]+)<\/style>/)![1];
  const hash = createHash("sha256").update(style).digest("base64");
  expect(page).toContain("default-src 'none'; style-src 'sha256-" + hash + "'");
  i.hypothesis = "Authorization: Bearer example";
  expect(() => renderHistory(data)).toThrow(/credential/);
});

test("history retains the launcher, named setup, entry and approved cumulative limit", () => {
  const data = snapshot(pair(["VV"], ["WV"], { split: "dev" }));
  const i = data.iterations[0];
  data.pending = i.base;
  i.status = "pending";
  delete i.decision;
  i.maxTokens = 100;
  i.spent = 101;
  const project = {
    invocation: "node ./agent-lab.mjs",
    config: ".agent-lab/setups/custom/lab.json",
    entry: "./-agent.mjs",
  };
  const history = () => renderHistory(data, undefined, project);
  const page = history();
  const config = " --config " + project.config;
  expect(page).toContain("node ./agent-lab.mjs iterate" + config + " --entry=-agent.mjs --split dev --resume " + i.base + " --max-tokens APPROVED_TOTAL");
  expect(page).toContain("node ./agent-lab.mjs restore " + i.candidate + " --out " + i.candidate + ".txt" + config);
  i.spent = 99;
  expect(history()).not.toContain("APPROVED_TOTAL");
  i.status = "incomparable";
  i.incomparable = "Run metadata mismatched";
  const stopped = history();
  expect(stopped).toContain("Run metadata mismatched");
  expect(stopped).toContain("node ./agent-lab.mjs abandon " + i.base + config);
  expect(stopped).toContain("node ./agent-lab.mjs inspect " + i.base);
  expect(stopped).toContain("node ./agent-lab.mjs inspect " + i.candidate);
  expect(stopped).not.toMatch(/ --resume |\.mjs report /);
  i.status = "abandoned";
  expect(history()).not.toMatch(/ --resume |\.mjs (report|abandon) /);
});

test("portable commands never embed private paths, raw shell fragments or unknown launchers", () => {
  const data = snapshot();
  const page = renderHistory(data, undefined, {
    invocation: "node ./agent-lab.mjs ; echo unsafe",
    config: "/home/user/private/custom.json",
    entry: "custom$(echo unsafe).mjs",
  });
  expect(page).toContain("agent-lab review v2 --out draft --config CONFIG");
  expect(page).toContain("--config CONFIG --entry ENTRY");
  expect(page).toContain("Replace CONFIG and ENTRY");
  expect(page).not.toMatch(/unsafe|\/home\/user|custom.json/);
});

test("unscored initial runs describe coverage and rebuild commands from portable fields", () => {
  const page = renderHistory(
    { current: null, iterations: [], versions: [], selections: [], pending: null },
    { run: "initial", verified: 0, expected: 2, incomplete: false, unscored: 2, iterate: "echo untrusted" },
    { invocation: "node ./agent-lab.mjs", config: "lab.json", entry: "ghp_private.mjs" },
  );
  expect(page).toContain("2 unscored probes on dev");
  expect(page).toContain("node ./agent-lab.mjs iterate --config lab.json --entry ENTRY --split dev");
  expect(page).not.toMatch(/0 \/ 2 verified|untrusted|ghp_private/);
});
