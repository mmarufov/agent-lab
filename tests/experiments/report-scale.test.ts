import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { renderReport, writeReport } from "../../packages/report/src/index";
import { compareRuns } from "../../packages/runner/src/compare";
import { hash, identity } from "../../packages/runner/src/trace";
import { pair } from "./reliability.fixture";
import { interrupted } from "./report.fixture";

function links(html: string) {
  const ids = [...html.matchAll(/ id="([^"]+)"/g)].map(m => m[1]);
  const anchors = new Set(ids);
  expect(anchors.size).toBe(ids.length);
  expect([...html.matchAll(/ href="#([^"]+)"/g)].filter(m => !anchors.has(m[1]))).toEqual([]);
}

function payload(html: string) {
  return JSON.parse(Buffer.from(html.match(/data:application\/json;base64,([^"]+)/)![1], "base64").toString());
}

test("a paused 100-trial case stores its 64 KiB source once with a bounded repeat index", () => {
  const rows = ["V".repeat(100)];
  const arms = pair(rows, rows);
  const source = "🧪".repeat(16384);
  for (const run of arms) {
    const c = run.manifest.cases[0];
    c.source = source;
    c.sourceHash = hash(source);
    run.manifest.identity = identity(run.manifest);
    run.attempts = [];
  }
  const result = compareRuns(...arms);
  const html = renderReport(result);
  expect(html.split(source)).toHaveLength(2);
  expect(Buffer.byteLength(html)).toBeLessThan(500_000);
  expect(html.match(/href="#trial-/g)!.length).toBeLessThan(600);
  expect(html).toContain('id="trial-99"');
  expect(html).toContain("No scored pairs");
  links(html);
  expect(payload(html)).toEqual(result);
});

test("compact repeats retain distinct attempts, changed answers and their checks", () => {
  const rows = Array<string>(3).fill("V".repeat(100));
  const result = compareRuns(...pair(rows, [rows[0], rows[1], "V".repeat(99) + "W"]));
  const html = renderReport(result);
  const last = html.split('<article id="trial-299"')[1].split("</article>")[0];
  expect(last).toContain("Same answer, checks, usage and events as trial 1");
  expect(last).toContain("Candidate · <span class=\"bad\">Failed");
  expect(last).toContain("Original model answer");
  expect(last).toContain(result.pairs[299].base!.evidence);
  expect(last).toContain(result.pairs[299].candidate!.evidence);
  expect(payload(html)).toEqual(result);
  links(html);
});

test("the streamed report matches the in-memory view and leaves no partial or replaced files", async () => {
  const scratch = process.env.RUNNER_TEMP || (existsSync("../.context/tmp") ? "../.context/tmp" : tmpdir());
  const dir = mkdtempSync(join(scratch, "report-write-"));
  try {
    const path = join(dir, "report.html");
    const c = interrupted();
    c.base.attempts[0].answer = "🧪".repeat(50000);
    await writeReport(path, c);
    const html = readFileSync(path, "utf8");
    expect(html).toEqual(renderReport(c));
    expect(payload(html)).toEqual(c);
    if (process.platform !== "win32") expect(statSync(path).mode & 0o777).toBe(0o600);
    writeFileSync(path, "keep this report");
    await expect(writeReport(path, c)).rejects.toMatchObject({ code: "EEXIST" });
    const files = ["report.html"];
    if (process.platform !== "win32") {
      const link = join(dir, "symlink");
      symlinkSync("report.html", link);
      await expect(writeReport(link, c)).rejects.toMatchObject({ code: "EEXIST" });
      files.push("symlink");
    }
    expect(readFileSync(path, "utf8")).toBe("keep this report");
    c.base.attempts[0].answer = "Authorization: Bearer private-value";
    await expect(writeReport(join(dir, "rejected.html"), c)).rejects.toThrow(/credential/);
    expect(readdirSync(dir).sort()).toEqual(files);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
