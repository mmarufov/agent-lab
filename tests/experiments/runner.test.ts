import { tmpdir } from "node:os";
import { describe, expect, it } from "vitest";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { once } from "node:events";
import { createServer } from "node:net";
import { join, relative, resolve } from "node:path";
import { compareRuns } from "../../packages/runner/src/compare";
import { exportBundle, verifyBundle } from "../../packages/runner/src/bundle";
import {
  hash,
  identity,
  processTrace,
  seal,
  validateRun,
} from "../../packages/runner/src/trace";
import {
  manifestSchema,
  type Attempt,
  type Run,
} from "../../packages/contracts/src/experiment";
import { execute } from "../../packages/runner/src/sandbox";

const demo = verifyBundle("packages/cli/demo");
function amend(
  a: Attempt,
  change: Partial<Attempt>,
  manifest = demo.base.manifest,
) {
  const { evidence, ...fields } = a;
  expect(evidence).toHaveLength(64);
  Object.assign(a, seal({ ...fields, ...change }, manifest));
}
function tmp() {
  const parent =
    process.env.RUNNER_TEMP ||
    (existsSync("../.context/tmp") ? resolve("../.context/tmp") : tmpdir());
  return mkdtempSync(join(parent, "runner-"));
}
describe("offline replay", () => {
  it("preserves the shorter wrong answer and all failed usage", () => {
    const c = compareRuns(demo.base, demo.candidate);
    expect(c.verdict).toBe("trade-off");
    expect(c.regressions).toEqual(["return"]);
    expect(c.totals.candidate.tokens).toBe(40);
    expect(c.totals.candidate.perVerified).toBe(40);
    expect(c.losses).toBe(1);
  });
  it("will not silently drop failures, unknown usage or broken collection", () => {
    const c = structuredClone(demo);
    c.candidate.attempts.pop();
    expect(compareRuns(c.base, c.candidate)).toMatchObject({
      savings: null,
      verdict: "inconclusive",
    });
    const b = structuredClone(demo.base);
    amend(b.attempts[0], { usage: null });
    expect(compareRuns(b, demo.candidate).savings).toBeNull();
    amend(b.attempts[0], {
      grade: null,
      verified: false,
      status: "error",
      error: "incomplete",
    });
    expect(compareRuns(b, demo.candidate).verdict).toBe("inconclusive");
  });
  it("fails closed on absent hashes, swapped runs and mismatched identities", () => {
    const c = structuredClone(demo);
    expect(() => compareRuns(c.candidate, c.base)).toThrow();
    c.candidate.manifest.runtime = "different image";
    c.candidate.manifest.identity = identity(c.candidate.manifest);
    expect(() => compareRuns(c.base, c.candidate)).toThrow();
    c.candidate.manifest.runtime = c.base.manifest.runtime = "";
    expect(() => compareRuns(c.base, c.candidate)).toThrow();
  });
  it("rejects duplicated trials and identities", () => {
    const c = structuredClone(demo);
    c.base.attempts.push(c.base.attempts[0]);
    expect(() => validateRun(c.base)).toThrow();
    c.base.attempts.pop();
    amend(
      c.candidate.attempts[0],
      { id: c.base.attempts[0].id },
      c.candidate.manifest,
    );
    expect(() => compareRuns(c.base, c.candidate)).toThrow();
  });
  it("rejects a wrong quote, a prefix impostor, missing exposure, and missing settlement", () => {
    for (const mutation of ["quote", "suffix", "sent", "early"]) {
      const b = structuredClone(demo.base);
      if (mutation === "sent") {
        b.manifest.measurement = "provider";
        b.manifest.identity = identity(b.manifest);
      }
      const a = b.attempts[0];
      if (mutation === "quote") a.grade!.refs[0].quote = "fabricated";
      if (mutation === "suffix")
        a.tools[0].result = a.tools[0].result
          .split("\n")
          .map((l) => l + " but actually failed")
          .join("\n");
      if (mutation === "early") a.events.pop();
      amend(a, {}, b.manifest);
      expect(() => validateRun(b)).toThrow();
    }
  });
  it("binds every record to exact run, proposal and source bytes", () => {
    const changed = structuredClone(demo.candidate);
    changed.manifest.sourceHash = changed.manifest.proposal!.hash =
      hash("another change");
    expect(() => validateRun(changed)).toThrow();
    const altered = structuredClone(demo.base);
    altered.manifest.id = "another-run";
    expect(() => validateRun(altered)).toThrow();
  });
  it("refuses an otherwise valid provider record with no matching model turns", () => {
    const b = structuredClone(demo.base);
    b.manifest.measurement = "provider";
    b.manifest.identity = identity(b.manifest);
    for (const a of b.attempts) {
      a.tools[0].sent = a.tools[0].result;
      amend(a, { calls: 99 }, b.manifest);
    }
    expect(() => validateRun(b)).toThrow(/provider|event/);
  });
  it("rejects broken event streams and guest claims of provider exposure", () => {
    for (const raw of [
      "",
      "{}",
      "not json",
      '{"type":"tool","sent":"secret"}',
      '{"type":"final","answer":"","calls":1,"usage":null}\n{}',
      '{"type":"final","answer":"","calls":1,"usage":{"input":5,"output":3,"cacheRead":0,"cacheWrite":0,"totalTokens":1}}',
    ])
      expect(() => processTrace(raw)).toThrow();
  });
  it("refuses a different proposal even if every attempt is re-sealed", () => {
    const c = structuredClone(demo.candidate);
    c.manifest.proposal!.diff += "\n+injected";
    for (const row of c.attempts) amend(row, {}, c.manifest);
    expect(() => validateRun(c)).toThrow(/diff/);
  });
  it("distinguishes full rows from a grep-like substring on the wrong line", () => {
    const b = structuredClone(demo.base);
    const a = b.attempts[0];
    const t = a.tools[0];
    const n = a.grade!.refs[0].line;
    const line = b.manifest.cases
      .find((c) => c.id === a.caseId)!
      .source.split("\n")[n - 1];
    for (const [name, prefix, ok] of [
      ["read", "L0001 note:9: ", false],
      ["read", "file:" + n + ": ", false],
      ["grep", "file:" + (n + 1) + ": ", false],
      ["grep", "file:" + n + "- ", false],
      ["grep", "file:" + n + ": ", true],
      ["grep", "file-" + n + "- ", true],
    ] as const) {
      t.name = name;
      t.result = prefix + line;
      amend(a, {});
      if (ok) expect(() => validateRun(b)).not.toThrow();
      else expect(() => validateRun(b)).toThrow(/citation/);
    }
  });
  it("blocks common credential material before export", () => {
    const dir = tmp();
    try {
      const c = structuredClone(demo);
      amend(
        c.candidate.attempts[0],
        { answer: "Authorization: Bearer example-secret" },
        c.candidate.manifest,
      );
      expect(() => exportBundle(c, join(dir, "out"))).toThrow(/credential/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
  it("only approves corroborated provider measurements with a positive clustered interval", () => {
    for (const measurement of [
      "fixture",
      "instrumented",
      "provider",
    ] as const) {
      const c = structuredClone(demo);
      for (const arm of [c.base, c.candidate]) {
        arm.manifest.measurement = measurement;
        arm.manifest.identity = identity(arm.manifest);
        for (const [i, row] of arm.attempts.entries()) {
          const b = structuredClone(demo.base.attempts[i]);
          b.tools[0].sent =
            measurement === "provider" ? b.tools[0].result : null;
          const tokens = arm === c.base ? 100 : 60;
          const { evidence: oldDigest, ...record } = b;
          expect(oldDigest).toHaveLength(64);
          amend(
            row,
            {
              ...record,
              id: row.id,
              events: [
                "assistant toolUse",
                "tool scan",
                "assistant stop",
                "settled",
              ],
              calls: 2,
              usage: {
                input: tokens - 5,
                output: 5,
                cacheRead: 0,
                cacheWrite: 0,
                totalTokens: tokens,
              },
            },
            arm.manifest,
          );
        }
      }
      const result = compareRuns(c.base, c.candidate);
      expect(result.interval).toEqual([40, 40]);
      expect(result.verdict).toBe(
        measurement === "fixture" ? "illustrative" : "inconclusive",
      );
      if (measurement !== "provider") continue;
      // Even identical settings and two apparently successful arms need
      // evidence these are the exact two runs in the locked final series.
      const series = {
        base: c.base.manifest.id,
        candidate: c.candidate.manifest.id,
        lock: c.candidate.manifest.sourceHash,
      };
      for (const arm of [c.base, c.candidate]) {
        arm.manifest.split = "final";
        arm.manifest.identity = identity(arm.manifest);
        for (const a of arm.attempts) amend(a, {}, arm.manifest);
      }
      expect(compareRuns(c.base, c.candidate).verdict).toBe("inconclusive");
      for (const arm of [c.base, c.candidate]) {
        arm.manifest = manifestSchema.parse({ ...arm.manifest, series });
        for (const a of arm.attempts) amend(a, {}, arm.manifest);
      }
      expect(compareRuns(c.base, c.candidate).verdict).toBe("ship");
      c.base.manifest.series!.candidate = "other-run";
      for (const a of c.base.attempts) amend(a, {}, c.base.manifest);
      expect(() => compareRuns(c.base, c.candidate)).toThrow(/matched/);
      c.candidate.manifest.series!.lock = hash("foreign");
      expect(() => validateRun(c.candidate)).toThrow(/locked/);
    }
  });
  it("prevents approval of a token-limited response even if a grader liked its content", () => {
    const b = structuredClone(demo.base);
    b.manifest.measurement = "provider";
    b.manifest.identity = identity(b.manifest);
    for (const a of b.attempts) {
      a.tools[0].sent = a.tools[0].result;
      amend(
        a,
        {
          calls: 2,
          events: [
            "assistant toolUse",
            "tool scan",
            "assistant length",
            "settled",
          ],
        },
        b.manifest,
      );
    }
    expect(() => validateRun(b)).toThrow(/Token-limited/);
    for (const a of b.attempts) {
      amend(
        a,
        { verified: false, grade: { ...a.grade!, correct: false } },
        b.manifest,
      );
    }
    expect(() => validateRun(b)).not.toThrow();
  });
  it("checks records after the checksum and never writes private fields", () => {
    const parent = tmp(),
      out = join(parent, "bundle");
    try {
      exportBundle(demo, out);
      expect(verifyBundle(out)).toEqual(demo);
      const file = join(out, "comparison.json"),
        clean = readFileSync(file, "utf8");
      expect(clean).not.toMatch(
        /"labels":|reasoning|provider\.json|NODE_ENV|HOME=/,
      );
      for (const mutate of [
        (r: Run) => {
          r.attempts[0].grade!.refs[0].quote = "fake";
        },
        (r: Run) => {
          r.manifest.cases[0].source += "changed";
        },
        (r: Run) => {
          r.attempts.pop();
        },
      ]) {
        const changed = structuredClone(demo);
        mutate(changed.base);
        const data = JSON.stringify(changed) + "\n";
        writeFileSync(file, data);
        expect(() => verifyBundle(out)).toThrow();
        writeFileSync(
          join(out, "SHA256SUMS"),
          hash(data) + "  comparison.json\n",
        );
        expect(() => verifyBundle(out)).toThrow();
      }
    } finally {
      rmSync(parent, { recursive: true, force: true });
    }
  });
});

it("denies host files, writes, credentials and direct access to inference", async () => {
  const raw = tmp(),
    cwd = join(raw, "job"),
    home = join(raw, "home"),
    entry = join(cwd, "probe.mjs");
  mkdirSync(cwd);
  mkdirSync(home);
  const secret = join(raw, "secret");
  writeFileSync(secret, "sentinel");
  writeFileSync(
    entry,
    `
    import fs from "node:fs";
    const results=[process.env.LAB_PRIVATE_SENTINEL];
    try {results.push(fs.readFileSync(${JSON.stringify(secret)},"utf8"))} catch {results.push("blocked")}
    try {fs.writeFileSync(import.meta.filename,"");results.push("wrote")} catch {results.push("blocked")}
    try {await fetch("http://127.0.0.1:11434/api/version");results.push("connected")} catch {results.push("blocked")}
    console.log(JSON.stringify(results))`,
  );
  const previous = process.env.LAB_PRIVATE_SENTINEL;
  process.env.LAB_PRIVATE_SENTINEL = "host-only";
  try {
    const response = await execute(
      { home, cwd, entry },
      10000,
      new AbortController().signal,
      raw,
    );
    expect(JSON.parse(response)).toEqual([
      null,
      "blocked",
      "blocked",
      "blocked",
    ]);
  } finally {
    if (previous === undefined) delete process.env.LAB_PRIVATE_SENTINEL;
    else process.env.LAB_PRIVATE_SENTINEL = previous;
    rmSync(raw, { recursive: true, force: true });
  }
}, 15000);

it.runIf(process.platform === "darwin")(
  "limits opt-in Unix sockets to the guest home and keeps TCP closed",
  async () => {
    const root = tmp();
    const cwd = join(root, "job");
    const entry = join(cwd, "probe.mjs");
    const outside = createServer((peer) => peer.end("outside"));
    const tcp = createServer((peer) => peer.end("tcp"));
    try {
      mkdirSync(cwd);
      // Bind real listeners so an absent service cannot look like a denial.
      const path = join(cwd, "other");
      const short = relative(process.cwd(), path);
      outside.listen(short.length < path.length ? short : path);
      await once(outside, "listening");
      tcp.listen(0, "127.0.0.1");
      await once(tcp, "listening");
      const address = tcp.address();
      if (!address || typeof address === "string") throw Error("Missing TCP test port.");
      writeFileSync(entry, `
        import { createConnection, createServer } from "node:net";
        import { once } from "node:events";
        async function read(target) {
          let text = "";
          try {
            for await (const chunk of createConnection(target)) text += chunk;
            return text;
          } catch (e) { return e.code; }
        }
        // Deeply nested experiment paths can exceed macOS's socket path limit.
        const file = "../" + process.argv[2] + "/s";
        const server = createServer(peer => peer.end("private"));
        let own;
        try {
          server.listen(file);
          await once(server, "listening");
          own = await read(file);
        } catch (e) { own = e.code; }
        finally { server.close(); }
        console.log(JSON.stringify({
          own, outside: await read("other"),
          tcp: await read({ host: "127.0.0.1", port: ${address.port} })
        }));`);
      for (const localSockets of [undefined, true]) {
        const slug = localSockets ? "on" : "off";
        const home = join(root, slug);
        const raw = join(root, "raw-" + slug);
        mkdirSync(home);
        mkdirSync(raw);
        const stdout = await execute(
          { home, cwd, entry, args: [slug], localSockets },
          5000,
          new AbortController().signal,
          raw,
        );
        expect(JSON.parse(stdout)).toEqual({
          own: localSockets ? "private" : "EPERM",
          outside: "EPERM",
          tcp: "EPERM",
        });
      }
    } finally {
      outside.close();
      tcp.close();
      rmSync(root, { recursive: true, force: true });
    }
  },
  15000,
);
