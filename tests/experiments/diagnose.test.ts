import { expect, test } from "vitest";
import { diagnose } from "../../packages/runner/src/diagnose";
import { pair } from "./reliability.fixture";

test("diagnostics prioritize failed tasks and count repeated UTF-8 bytes without leaking text", () => {
  const [, run] = pair(["V", "V"], ["V", "W"]);
  const [good, bad] = run.attempts;
  good.usage!.totalTokens = 999;
  const text = "private answer 🌗";
  bad.answer = text;
  bad.tools = [0, 1].map((i) => ({
    id: "file" + i,
    name: "attachment",
    args: { file: "private filename" },
    sent: text,
    result: text,
    error: false,
  }));
  bad.events = ["context file0", "context file1", "assistant stop", "settled"];
  const output = diagnose(run);
  expect(output.result.next).toContain("--case case-1");
  expect(output.result.mostExpensive[0].caseId).toBe("case-0");
  expect(output.result.failures[0]).toMatchObject({
    duplicateBytes: Buffer.byteLength(text),
    sentBytes: 2 * Buffer.byteLength(text),
    unchangedAttachments: ["file0", "file1"],
  });
  expect(JSON.stringify(output)).not.toContain("private");
});

test("missing counts and unscored probes remain distinct from measured failures", () => {
  const [, run] = pair(["V", "V"], ["W", "W"], { tokens: null, measurement: "instrumented" });
  run.attempts[0].grade!.checks.push({ name: "labeled", pass: false, detail: "not labeled" });
  const { result } = diagnose(run);
  expect(result).toMatchObject({ failedAttemptTokens: null, unscored: 1, tokens: null });
  expect(result.failures).toHaveLength(1);
  expect(result.failures[0].sentBytes).toBeNull();
});
