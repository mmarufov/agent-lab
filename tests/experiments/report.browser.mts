// Run after building the CLI. No application server or model is needed.
import {tmpdir} from "node:os";
import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium, expect, type Page } from "@playwright/test";
import type { Comparison } from "../../packages/contracts/src/experiment";
import { renderReport } from "../../packages/report/src/index";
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

try {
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
    await page.close();
  }
} finally {
  await browser.close();
  rmSync(dir, { recursive: true, force: true });
}
