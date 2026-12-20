import {
  attemptSchema,
  manifestSchema,
  type Manifest,
  type Run,
} from "../../packages/contracts/src/experiment";
import { verifyBundle } from "../../packages/runner/src/bundle";
import { hash, identity, seal } from "../../packages/runner/src/trace";

// Synthetic traces only. Reuse the demo's diff and lineage, never its scores.
const demo = verifyBundle("packages/cli/demo");
const series = {
  base: demo.base.manifest.id,
  candidate: demo.candidate.manifest.id,
  lock: demo.candidate.manifest.sourceHash,
};

// Each row is one task. V = verified, C = correct but missing citation,
// U = unsupported, W = wrong. Each character is one matched trial.
export function pair(
  before = ["VVVVVC", "VVVVVC"],
  after = ["VVVVVV", "VVVVVV"],
  options: {
    measurement?: Manifest["measurement"];
    split?: string;
    unpaired?: boolean;
    groups?: string[];
    tokens?: number | null;
    time?: number;
  } = {},
): [Run, Run] {
  const measurement = options.measurement ?? "provider";
  const cases = before.map((_, i) => {
    const id = "case-" + i;
    const source = "L0001 confirmed " + i;
    return {
      id,
      group: options.groups?.[i] ?? id,
      source,
      sourceHash: hash(source),
      labelsHash: hash("synthetic"),
    };
  });
  const build = (variant: Manifest["variant"], rows: string[]): Run => {
    const manifest = manifestSchema.parse({
      ...demo[variant].manifest,
      trials: before[0].length,
      cases,
      measurement,
      split: options.split ?? "final",
      series: options.unpaired ? undefined : series,
      objective: "reliability",
    });
    manifest.identity = identity(manifest);
    const provider = measurement === "provider";
    const tokens = variant === "base" || options.tokens === undefined ? 100 : options.tokens;
    const attempts = cases.flatMap(({ id, source }, i) =>
      [...rows[i]].map((status, j) => {
        const verified = status === "V";
        const answer = verified ? source : status;
        return seal(
          attemptSchema.omit({ evidence: true }).parse({
            id: variant + "-" + id + "-" + j,
            caseId: id,
            trial: j + 1,
            status: "complete",
            error: null,
            elapsedMs: variant === "base" ? 100 : (options.time ?? 100),
            startedAt: "2026-01-01T00:00:00Z",
            answer,
            ...(provider && {
              providerAnswer:
                variant === "candidate" && before[i][j] !== status
                  ? "  L9000 confirmed " + i + "\n"
                  : answer,
            }),
            tools: [
              {
                id: "scan",
                name: "read",
                args: {},
                error: false,
                result: source,
                sent: provider ? source : null,
              },
            ],
            usage:
              tokens === null
                ? null
                : {
                    input: tokens,
                    output: 0,
                    cacheRead: 0,
                    cacheWrite: 0,
                    totalTokens: tokens,
                  },
            calls: 2,
            events: ["assistant toolUse", "tool scan", "assistant stop", "settled"],
            grade: {
              correct: status !== "W",
              citations: verified,
              unsupported: status === "U",
              format: true,
              abstained: false,
              checks: [{ name: "synthetic", pass: verified, detail: status }],
              refs: verified ? [{ line: 1, quote: "confirmed", toolId: "scan" }] : [],
            },
            verified,
          }),
          manifest,
        );
      }),
    );
    return { manifest, attempts };
  };
  return [build("base", before), build("candidate", after)];
}
