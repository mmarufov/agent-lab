import { expect, test } from "vitest";
import { renderReport } from "../../packages/report/src/index";
import { compareRuns } from "../../packages/runner/src/compare";
import { pair } from "./reliability.fixture";
import { hostile, interrupted, repeated } from "./report.fixture";

test("the script-free report escapes arbitrary text and preserves comparison JSON", () => {
  const c = interrupted();
  const html = renderReport(c);
  expect(html).not.toMatch(/<script|<img|\u202e/);
  expect(html).toContain("default-src 'none'");
  expect(html).toContain("&lt;/pre&gt;");
  expect(html).toContain("\\u001b[31m\\u202e");
  const payload = html.match(/data:application\/json;base64,([^"]+)/)?.[1];
  expect(JSON.parse(Buffer.from(payload!, "base64").toString())).toEqual(c);
  expect(renderReport(c)).toEqual(html);
});

test("unknown usage, missing attempts and unconfirmed evidence stay visible", () => {
  const c = interrupted();
  const html = renderReport(c);
  expect(html).toContain("inconclusive");
  expect(html).toContain("Unknown tokens");
  expect(html).toContain("No attempt recorded");
  expect(html).toContain("Quote in result · Yes");
  expect(html).toContain("Quote in model request · Unknown");
  const tool = c.base.attempts[0].tools[0];
  tool.sent = "replacement";
  expect(renderReport(c)).toContain("Quote in model request · No");
  tool.sent = hostile;
  expect(renderReport(c)).toContain("Quote in model request · Yes");
  c.pairs = [];
  expect(renderReport(c)).toContain("No paired records available");
});

test("a successful synthetic comparison remains illustrative and all repeat links resolve", () => {
  const html = renderReport(repeated("pass"));
  expect(html).toContain('<h1 class="wait">illustrative</h1>');
  expect(html).toContain("Private evidence");
  expect(html).toContain("96 recorded attempts");
  const ids = [...html.matchAll(/ id="([^"]+)"/g)].map(m => m[1]);
  const anchors = new Set(ids);
  expect(anchors.size).toEqual(ids.length);
  expect([...html.matchAll(/ href="#([^"]+)"/g)].filter(m => !anchors.has(m[1]))).toEqual([]);
});

test("missing repeats never lower the task's apparent token or latency totals", () => {
  const html = renderReport(repeated("missing"));
  expect(html).toContain('<h1 class="wait">inconclusive</h1>');
  expect(html).toContain("95 recorded attempts");
  expect(html).toMatch(/2 \/ 2<\/strong><br>\s*<small class="wait">Incomplete · 3 expected/);
});

test("report blocks likely credentials in the embedded evidence", () => {
  const c = interrupted();
  c.base.attempts[0].answer = "Authorization: Bearer private-value";
  expect(() => renderReport(c)).toThrow(/credential/);
});

test("offers a source lookup for a claimed row with no accepted citation", () => {
  const c = interrupted();
  const a = c.base.attempts[0];
  a.grade!.refs = [];
  a.answer = "L0001 L0001 L0777";
  const html = renderReport(c);
  expect(html.match(/Look up L0001/g)).toHaveLength(1);
  expect(html).toContain("L0777 · No matching source line");
  expect(html).toContain("Unverified line mentions");
  expect(html).toContain("Request unknown");
  expect(html).not.toContain("Citation 1");
  expect(html).not.toContain("<img");
});

test("links individual losses and newly unsupported answers from the verdict", () => {
  const html = renderReport(repeated("regression"));
  expect(html).toContain("Lost verification (1)");
  expect(html).toContain("New unsupported flags (1)");
  expect(html).toContain('href="#trial-47">task-15 · 3');
});

test("shows reliability changes, costs and drafts separately from token savings", () => {
  const c = compareRuns(...pair(undefined, undefined, { time: 111, tokens: null }));
  const html = renderReport(c);
  expect(html).toContain("Relative gain in verified answers<strong>+20%");
  expect(html).toContain("+16.67 to +16.67 percentage points");
  expect(html).toContain(">Total tokens</th><td>Unknown");
  expect(html).toContain(">Total elapsed time</th><td>+11%");
  expect(html).toContain("Over limit");
  expect(html).toContain("Edited candidate answers (2)");
  expect(html.match(/Original model answer/g)).toHaveLength(2);
  expect(html).not.toContain("Did the candidate reduce token use");
  expect(renderReport(interrupted())).not.toContain("Reliability cost limits");
  c.pairs[5].candidate!.providerAnswer = hostile;
  expect(renderReport(c)).not.toMatch(/<script|<img|\u202e/);
});
