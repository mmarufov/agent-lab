// Run after building the CLI. No application server or model is needed.
import {tmpdir} from "node:os";
import { strict as assert } from "node:assert";
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium, expect, type Page } from "@playwright/test";
import type { Comparison } from "../../packages/contracts/src/experiment";
import { renderReport, writeReport } from "../../packages/report/src/index";
import { renderHistory } from "../../packages/report/src/history";
import { compareRuns } from "../../packages/runner/src/compare";
import { interrupted, repeated, reportComparison, reportHistory } from "./report.fixture";
import { pair } from "./reliability.fixture";

const scratch = process.env.RUNNER_TEMP ||
  (existsSync("../.context/tmp") ? resolve("../.context/tmp") : tmpdir());
const dir = mkdtempSync(resolve(scratch, "report-"));
const browser = await chromium.launch(
  existsSync("/Applications/Google Chrome.app") ? { channel: "chrome" } : {},
);

async function download(page: Page, comparison: Comparison) {
  const [file] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("link", { name: "Download JSON" }).click(),
  ]);
  assert.equal(file.suggestedFilename(), "comparison.json");
  assert.deepEqual(JSON.parse(readFileSync(await file.path(), "utf8")), comparison);
}

async function fits(page: Page) {
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
}

async function sdkStudy(page: Page, file: string, width: number) {
  await page.goto(pathToFileURL(file).href);
  await expect(page.locator("script,iframe")).toHaveCount(0);
  await expect(page.locator(".overview strong")).toHaveText([
    "51.6% fewer tokens", "11 → 22 / 24 verified",
  ]);
  await fits(page);
  const saving = page.locator("#efficiency");
  await page.locator('.overview a[href="#efficiency"]').press("Enter");
  await expect(saving).toBeFocused();
  await expect(saving.locator("summary .result")).toHaveCount(16);
  await expect(saving.locator(".stats")).toContainText("12 → 12 / 16");
  await expect(saving.locator(".token-row strong")).toHaveText(["22,520", "10,890"]);
  await saving.getByText("Input, output and cache tokens", { exact: true }).click();
  await expect(saving.getByRole("table", { name: "Provider token counts" })).toContainText("Cache reads");
  await fits(page);
  await saving.getByRole("link", { name: "Back to overview" }).click();
  await expect(page.locator("h1")).toBeInViewport();

  await page.getByRole("navigation", { name: "Experiments" }).getByRole("link", { name: /reliability/ }).click();
  const reliability = page.locator("#reliability");
  await expect(reliability).toBeFocused();
  await expect(reliability.locator("summary .result")).toHaveCount(24);
  await expect(reliability).toContainText("Release checks fail");
  const misses = reliability.locator("summary").filter({ hasText: "pr-526 /" });
  await expect(misses).toHaveCount(2);
  for (const trial of [1, 2]) {
    await expect(misses.nth(trial - 1).locator(".result > span")).toHaveText([
      "pr-526 / " + trial, "BLOCK 3329", "BLOCK 3322 ×", "BLOCK 3322 ×",
    ]);
  }
  const trial = reliability.locator("details").filter({ has: page.getByText("pr-526 / 1", { exact: true }) });
  const before = trial.getByLabel("Baseline tool response");
  const after = trial.getByLabel("Candidate tool response");
  await misses.first().press("Space");
  await expect(before).toBeVisible();
  await expect(after).toBeVisible();
  const rows = JSON.parse(await before.innerText());
  assert.deepEqual(rows.map((row: { id: number }) => row.id), [3320, 3329, 3322, 3328]);
  assert.equal(rows[1].status, "queued");
  assert.equal(rows[2].conclusion, "failure");
  assert.deepEqual(JSON.parse(await after.innerText()), rows.slice(0, 3));
  const left = await before.boundingBox(), right = await after.boundingBox();
  assert(left && right);
  if (width === 320) assert(right.y >= left.y + left.height);
  else assert(right.x >= left.x + left.width);
  await fits(page);
  await misses.first().click();
  await expect(after).toBeHidden();

  await reliability.getByText("Development results and decision rules", { exact: true }).click();
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    reliability.getByRole("link", { name: "Held-out JSON" }).click(),
  ]);
  assert.equal(download.suggestedFilename(), "reliability-validation.json");
  assert.deepEqual(JSON.parse(readFileSync(await download.path(), "utf8")),
    JSON.parse(readFileSync("packages/cli/vercel-study/follow-up/validation/comparison.json", "utf8")));
  await fits(page);
}

async function openNextSteps(page: Page) {
  const next = page.getByRole("complementary", { name: "Choose what happens next" });
  await expect(next).toContainText("agent-lab review v2");
  const choices = next.locator("summary");
  await expect(choices).toHaveText(["Accept for review", "Keep iterating from v2", "Return to v1"]);
  await fits(page);
  for (const choice of await choices.all()) {
    await choice.focus();
    await page.keyboard.press("Enter");
  }
  await expect(next.locator("details[open]")).toHaveCount(3);
  await expect(page.locator(".next pre")).toHaveText([
    "agent-lab review v2 --out draft",
    "agent-lab iterate --split dev --continue-from v2",
    "agent-lab select v1",
  ]);
  await expect(page.locator(".next pre").first()).toBeVisible();
  await fits(page);
}

async function check(page: Page, file: string, c: Comparison) {
  await page.goto(pathToFileURL(file).href);
  await expect(page.locator(".arms").first()).toHaveCSS("display", "grid");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(c.verdict);
  await expect(page.locator("article")).toHaveCount(c.pairs.length);
  await fits(page);
  await page.getByRole("link", { name: "Trials", exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("#cases")).toBeFocused();
  const first = c.pairs[0];
  const source = c.base.manifest.cases.find(s => s.id === first.caseId)!;
  const ref = first.base!.grade!.refs[0];
  await page.getByRole("link", { name: first.caseId + " / " + first.trial, exact: true }).click();
  await expect(page.locator("#trial-0")).toBeFocused();
  await page.locator("#trial-0").getByRole("link", { name: /Citation 1/ }).first().click();
  const citation = page.locator("#b0-ref-0");
  await expect(citation).toBeFocused();
  await expect(citation.locator("code").first()).toHaveText(source.source.split("\n")[ref.line - 1]
    .replaceAll("\u001b", "\\u001b").replaceAll("\u202e", "\\u202e"));
  await citation.getByRole("link", { name: /Tool result/ }).click();
  const tool = page.locator("#b0-tool-0");
  await expect(tool).toBeInViewport();
  await page.keyboard.press("Tab");
  await expect(tool.locator("summary")).toBeFocused();
  await page.keyboard.press("Space");
  await expect(tool.locator("code").nth(1)).toBeVisible();
  await expect(tool.locator("code").nth(1)).toContainText(ref.quote.split("\u001b")[0]);
  await fits(page);
  await page.locator("#trial-0").getByRole("link", { name: "Candidate diff" }).click();
  await expect(page.locator("#change")).toBeFocused();
  await expect(page.locator("#change > pre")).toBeVisible();
  await page.getByRole("link", { name: "Back to decision" }).click();
  await expect(page.locator("#decision")).toBeFocused();
  await download(page, c);
}

// A copyable command has to work verbatim in the project it came from.
// Assert exact expected argv before executing it directly, without a shell.
async function namedHistory(page: Page, width: number) {
  const cwd = mkdtempSync(resolve(dir, "developer-"));
  const file = (name: string) => resolve(cwd, name);
  copyFileSync("packages/cli/dist/agent-lab.mjs", file("agent-lab.mjs"));
  const lab = "node ./agent-lab.mjs ";
  function run(expected: number, args: string[]) {
    const { status, stdout, stderr } = spawnSync(process.execPath, ["./agent-lab.mjs", ...args, "--json"], {
      cwd, encoding: "utf8", timeout: 15000,
    });
    assert.equal(status, expected, stdout + stderr);
    return JSON.parse(stdout).result;
  }
  writeFileSync(file("-agent.mjs"), "export default text => text.trim()\n");
  writeFileSync(file("agent-lab.cases.json"), JSON.stringify({
    task: "Preserve leading zeros", cases: [{ input: " 012 ", expected: "012" }],
  }));
  const setup = run(0, ["setup", "--name", "custom", "--entry=./-agent.mjs"]);
  assert.equal(setup.config, ".agent-lab/setups/custom/lab.json");
  assert.match(setup.next, /--entry=-agent\.mjs/);
  const candidate = "export default text => String(Number(text))\n";
  writeFileSync(file(setup.created.candidate), candidate);
  writeFileSync(file("stop"), "");
  const config = "--config " + setup.config;
  const launch = "iterate " + config + " --entry=-agent.mjs --split dev";
  const paused = run(2, [...launch.split(" "), "--pause-file", "stop"]);
  assert.ok(paused.pending);
  const history = run(0, ["history", "--config", setup.config, "--out", "history.html"]);
  const { base, candidate: id } = history.iterations[0];
  assert.equal(base, paused.pending);
  await page.goto(pathToFileURL(file("history.html")).href);
  await page.getByText("Inspect runs and recover this candidate").click();
  await fits(page);
  const commands = page.locator("#run-0 pre code");
  const resume = await commands.filter({ hasText: " --resume " }).innerText();
  const restore = await commands.filter({ hasText: " restore " }).innerText();
  assert.equal(resume, lab + launch + " --resume " + base);
  assert.equal(restore, lab + "restore " + id + " --out " + id + ".txt " + config);
  const resumed = run(1, resume.slice(lab.length).split(" "));
  assert.equal(resumed.pending, null);
  assert.equal(resumed.decision.metrics.scored, 1);
  assert.equal(resumed.decision.metrics.losses, 1);
  run(0, restore.slice(lab.length).split(" "));
  assert.equal(readFileSync(file(id + ".txt"), "utf8"), candidate);
  console.log(width, "px · copied named history commands resume a real run and restore the exact candidate");
}

async function compactNavigation(page: Page, path: string, width: number) {
  await page.goto(pathToFileURL(path).href);
  await expect(page.locator("article:visible")).toHaveCount(0);
  const last = page.locator("#row-299 a");
  await last.focus();
  await page.keyboard.press("Enter");
  const trial = page.locator("#trial-299");
  await expect(trial).toBeFocused();
  await expect(page.locator("article:visible")).toHaveCount(1);
  await trial.getByRole("link", { name: /Full source/ }).click();
  const source = page.locator(".source:target");
  await expect(source).toBeFocused();
  await expect(source).toContainText("L0001 confirmed 2");
  await source.getByRole("link", { name: "Trial 90", exact: true }).click();
  await expect(page.locator("#trial-289")).toBeFocused();
  await page.locator("#trial-289").getByRole("link", { name: /Same answer/ }).first().click();
  await expect(page.locator("#b200")).toBeFocused();
  await page.locator("#trial-200").getByRole("link", { name: /Citation 1/ }).first().click();
  await expect(page.locator("#b200-ref-0")).toBeFocused();
  await page.locator("#b200-ref-0").getByRole("link", { name: /Tool result/ }).click();
  await expect(page.locator("#b200-tool-0")).toBeInViewport();
  await page.locator("#trial-200").getByRole("link", { name: "Back to trial row" }).last().click();
  await expect(page.locator("#row-200")).toBeFocused();
  await fits(page);
  console.log(width, "px · compact trials, shared evidence, source and keyboard navigation passed");
}

try {
  const compactFile = resolve(dir, "compact.html");
  const rows = Array<string>(3).fill("V".repeat(100));
  await writeReport(compactFile, compareRuns(...pair(rows, rows)));
  const hostile = interrupted();
  hostile.base.attempts[0].answer += "🧪" + "x".repeat(2000);
  const file = resolve(dir, "hostile.html");
  writeFileSync(file, renderReport(hostile));
  const series = repeated("regression");
  const seriesFile = resolve(dir, "series.html");
  writeFileSync(seriesFile, renderReport(series));
  const reliability = compareRuns(...pair());
  const gainFile = resolve(dir, "gain.html");
  writeFileSync(gainFile, renderReport(reliability));
  const accepted = reportComparison(pair(["WWV", "WWV", "WWV"], ["WVV", "VVV", "VVV"]));
  const acceptedFile = resolve(dir, "accepted.html");
  const historyFile = resolve(dir, "history.html");
  writeFileSync(acceptedFile, renderReport(accepted, false, { current: "v2", previous: "v1" }));
  writeFileSync(historyFile, renderHistory(reportHistory(accepted)));
  const repairFile = resolve(dir, "repair.html");
  const {result: study} = JSON.parse(execFileSync(process.execPath, [
    "packages/cli/dist/agent-lab.mjs", "demo", "--framework", "openclaw", "--out", repairFile, "--json",
  ], {encoding:"utf8"}));
  assert.equal(study.recorded, true);
  const sdkFile = resolve(dir, "sdk.html");
  execFileSync(process.execPath, [
    "packages/cli/dist/agent-lab.mjs", "demo", "--framework", "vercel-ai", "--out", sdkFile,
  ]);
  const errors: string[] = [];
  for (const width of [1280, 320]) {
    const page = await browser.newPage({
      viewport: { width, height: 840 }, colorScheme: width === 320 ? "dark" : "light",
      javaScriptEnabled: width === 1280, offline: true,
    });
    page.setDefaultTimeout(5000);
    page.on("request", r => { if (!r.url().startsWith("file:")) errors.push(r.url().slice(0, 100)); });
    page.on("console", m => { if (m.type() === "error") errors.push(m.text()); });
    await check(page, file, hostile);
    await expect(page.locator("img,script,iframe")).toHaveCount(0);
    await expect(page.locator("body")).toContainText("Quote in model request · Unknown");
    assert.deepEqual(errors, []);
    console.log(width, "px · hostile text, unknown evidence, links, keyboard, download passed");
    const output = resolve(dir, "demo-" + width + ".html");
    const { result } = JSON.parse(execFileSync(process.execPath, [
      "packages/cli/dist/agent-lab.mjs", "demo", "--out", output, "--json",
    ], { encoding: "utf8" }));
    assert.equal(result.recorded, true);
    await check(page, output, result.comparison);
    await expect(page.locator("#decision")).toContainText("Recorded example");
    await expect(page.locator(".metrics")).toContainText(
      result.comparison.totals.base.verified + " → " + result.comparison.totals.candidate.verified,
    );
    await page.locator("#decision").getByRole("link", { name: "return", exact: true }).click();
    const regression = page.locator("article:target");
    await expect(regression).toContainText("return · Trial");
    await expect(regression).toContainText("Baseline · Verified");
    await expect(regression).toContainText("Candidate · Failed");
    await expect(regression.locator("details[open]")).toContainText("Fail");
    await fits(page);
    assert.deepEqual(errors, []);
    console.log(width, "px · recorded CLI output, offline navigation and JSON parity passed");
    await page.goto(pathToFileURL(seriesFile).href);
    await page.getByRole("link", {name:"Tasks", exact:true}).click();
    await expect(page.locator("#tasks")).toBeFocused();
    const rows = page.locator("#tasks tbody tr");
    await expect(rows).toHaveCount(16);
    const task = rows.first();
    await expect(task).toContainText("task-15");
    await expect(task).toContainText("Regression");
    await expect(task.locator("td").first()).toContainText("3 / 3");
    await expect(task.locator("td").last()).toContainText("2 / 3");
    await expect(task.locator("td").last()).toContainText("30 tokens");
    await expect(task.locator("td").last()).toContainText("10 ms");
    await page.keyboard.press("Tab");
    await expect(task.getByRole("link")).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.locator("#row-45")).toBeFocused();
    await expect(page.locator("#row-46 td").last()).toContainText("Format failed");
    await expect(page.locator("#row-46 td").last()).toContainText("Verified");
    await expect(page.locator("#row-47 td").last()).toContainText("Unsupported claim");
    await page.locator("#row-46 a").click();
    await page.locator("#trial-46").getByRole("link", { name: "Trial 3", exact: true }).click();
    await expect(page.locator("#trial-47")).toBeFocused();
    await page.locator("#trial-47").getByRole("link", { name: "Back to trial row" }).last().click();
    await expect(page.locator("#row-47")).toBeFocused();
    const chronology = page.locator("#cases details");
    await chronology.locator("summary").click();
    await expect(chronology.locator("li")).toHaveCount(96);
    await expect(chronology.locator("li").first()).toContainText("Trial 1 · Candidate");
    await expect(chronology.locator("li").nth(2)).toContainText("Trial 2 · Baseline");
    await fits(page);
    await chronology.locator("a").first().click();
    await expect(page.locator("#c0")).toBeFocused();
    await download(page, series);
    assert.deepEqual(errors, []);
    console.log(width, "px · 48 synthetic pairs, source size, flags, chronology and repeat navigation passed");
    await page.goto(pathToFileURL(gainFile).href);
    await expect(page.locator(".metrics")).toContainText("+20%");
    await expect(page.locator("#decision")).toContainText("percentage points");
    await expect(page.getByRole("table", { name: "Reliability cost limits" })).toContainText("Within limit");
    await fits(page);
    await page.getByRole("link", { name: "case-0 · 6", exact: true }).click();
    await expect(page.locator("#trial-5")).toBeFocused();
    const draft = page.locator("#trial-5 .arms > div").last().locator("details[open]");
    await expect(draft).toContainText("Original model answer");
    await expect(draft).toContainText("L9000 confirmed 0");
    await expect(page.locator("#trial-5 .arms > div").last()).toContainText("L0001 confirmed 0");
    await fits(page);
    await download(page, reliability);
    assert.deepEqual(errors, []);
    console.log(width, "px · synthetic reliability interval, budget, model draft and edited answer passed");
    await page.goto(pathToFileURL(acceptedFile).href);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Saved v2 as the local baseline");
    await expect(page.locator(".outcome")).toContainText("Release checks still block deployment");
    await expect(page.locator(".outcome")).toContainText("8/9 passed · 1 carried over · 0 new failures");
    await openNextSteps(page);
    await page.getByRole("link", { name: "Inspect case-0 · Trial 1" }).click();
    await expect(page.locator("#trial-0")).toBeFocused();
    await expect(page.locator("#trial-0")).toContainText("Baseline · Failed");
    await expect(page.locator("#trial-0")).toContainText("Candidate · Failed");
    await download(page, accepted);
    await page.goto(pathToFileURL(historyFile).href);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Current baseline · v2");
    await openNextSteps(page);
    await page.getByRole("link", { name: /Saved from v1/ }).click();
    await expect(page.locator("#run-0")).toBeFocused();
    await expect(page.locator("#run-0")).toContainText("Saved v2");
    await fits(page);
    assert.deepEqual(errors, []);
    console.log(width, "px · accepted version, inherited failure and offline next steps passed");
    await page.goto(pathToFileURL(repairFile).href);
    await expect(page.locator("header")).toContainText("Recorded example");
    await expect(page.locator("h1")).toContainText(study.repair.status.toUpperCase());
    await expect(page.locator("main")).toContainText("confirm-15");
    await expect(page.locator("main")).toContainText("0/2 → 2/2");
    await expect(page.locator("article")).toHaveCount(2);
    await expect(page.locator("article").first()).toContainText("56 → 58");
    await expect(page.locator("article").last()).toContainText("Separate validation");
    await expect(page.locator("footer")).toContainText(study.repair.validation.comparison);
    await expect(page.locator("script,iframe")).toHaveCount(0);
    await fits(page);
    assert.deepEqual(errors, []);
    console.log(width, "px · two recorded OpenClaw sets, repair and release checks passed");
    await sdkStudy(page, sdkFile, width);
    assert.deepEqual(errors, []);
    console.log(width, "px · offline SDK study navigation, token counts, wrong run ID and download passed");
    await compactNavigation(page, compactFile, width);
    await namedHistory(page, width);
    assert.deepEqual(errors, []);
    await page.close();
  }
} finally {
  await browser.close();
  rmSync(dir, { recursive: true, force: true });
}
