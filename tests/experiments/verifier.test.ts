import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, it } from "vitest";
import { runVerifier } from "../../packages/runner/src/verifier";

const scratch = existsSync("../.context/tmp")
  ? resolve("../.context/tmp")
  : tmpdir();
async function verify(
  code: string,
  input: string,
  timeout?: number,
  signal = new AbortController().signal,
) {
  const dir = mkdtempSync(join(scratch, "verify-"));
  const file = join(dir, "verifier.mjs");
  try {
    writeFileSync(file, code);
    return await runVerifier(file, input, signal, timeout);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

it("checks a large private payload while draining verifier diagnostics", async () => {
  const input = JSON.stringify({ tools: [{ sent: "🔎".repeat(600_000) }] });
  const body =
    'import fs from "node:fs"; process.stderr.write("x".repeat(512_000)); console.log(fs.readFileSync(0).length)';
  expect(await verify(body, input)).toBe(Buffer.byteLength(input) + "\n");
});
it("distinguishes a host verifier timeout from guest execution and cancellation", async () => {
  const body = "setInterval(()=>{},1000)";
  await expect(verify(body, "test", 120)).rejects.toThrow(
    "Host verifier timed out after 120 ms",
  );
  const controller = new AbortController();
  const pending = verify(body, "test", 5000, controller.signal);
  controller.abort();
  await expect(pending).rejects.toMatchObject({ name: "AbortError" });
});
it("rejects a failed subprocess even when stdout contains a valid result", async () => {
  await expect(
    verify('console.log("{}");process.exitCode=1;', "test"),
  ).rejects.toThrow();
  await expect(
    verify('process.stdout.write("x".repeat(2**21))', "test"),
  ).rejects.toThrow(/maxBuffer/);
});

it("reaps inherited verifier pipes without waiting for a helper to finish", async () => {
  const body = `
    import { spawn } from "node:child_process";
    const helper = spawn(process.execPath, ["-e", "setTimeout(()=>{},5000)"], {stdio:"inherit"});
    helper.unref();
    console.log("graded");
  `;
  expect(await verify(body, "", 2000)).toBe("graded\n");
});

it("rejects invalid verifier bytes before they can be coerced into valid JSON", async () => {
  await expect(verify('process.stdout.write(Buffer.from([34, 255, 34]))', "")).rejects.toThrow(/UTF-8/);
  await expect(verify('process.stdout.write(Buffer.from([226, 130, 172]))', "")).resolves.toBe("€");
});
