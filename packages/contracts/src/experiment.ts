import { z } from "zod";

const id = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/);
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const count = z.int().nonnegative();
const text = z.string().trim().min(1);
const variant = z.enum(["base", "candidate"]);
const caseInfo = z.strictObject({
  id,
  split: id,
  group: id,
  source: text,
  labels: text,
});
export const configSchema = z.strictObject({
  version: z.literal(1),
  task: text,
  verifier: text,
  timeoutMs: z.int().min(100).max(1800000),
  trials: z.int().min(1).max(100),
  base: text,
  candidate: text,
  hypothesis: text,
  cases: z.array(caseInfo).min(1),
  measurement: z.enum(["fixture", "instrumented", "provider"]),
  objective: z.literal("reliability").optional(),
  adapter: text.optional(),
  hostFiles: z.array(text).max(64).optional(),
  settings: z.record(z.string(), z.unknown()).optional(),
  lock: hash.optional(),
  seed: count.default(42),
});
export type Config = z.infer<typeof configSchema>;
export const usageSchema = z
  .strictObject({
    input: count,
    output: count,
    cacheRead: count,
    cacheWrite: count,
    totalTokens: count,
  })
  .refine(
    (u) => u.totalTokens === u.input + u.output + u.cacheRead + u.cacheWrite,
    "Inconsistent token total",
  );
export type Usage = z.infer<typeof usageSchema>;
// Host reads taken independently of the assistant. Preserve the exact bytes
// of each serialized observation, including whitespace. A change followed by
// an undo must not look like a run with no writes.
const observation = z.string().refine((s) => !!s.trim(), "Blank observation");
export const outcomeSchema = z.strictObject({
  before: observation,
  after: observation,
  changes: z.array(observation),
});
export const toolSchema = z.strictObject({
  id: text,
  name: text,
  args: z.record(z.string(), z.unknown()),
  result: z.string(),
  error: z.boolean(),
  sent: z.string().nullable(),
});
export type Tool = z.infer<typeof toolSchema>;
export const gradeSchema = z.strictObject({
  correct: z.boolean(),
  citations: z.boolean(),
  format: z.boolean(),
  unsupported: z.boolean(),
  abstained: z.boolean(),
  checks: z
    .array(
      z.strictObject({ name: text, pass: z.boolean(), detail: z.string() }),
    )
    .min(1),
  refs: z.array(
    z.strictObject({
      line: z.int().positive(),
      quote: z
        .string()
        .min(1)
        .refine((q) => !!q.trim()),
      toolId: text,
    }),
  ),
});
export type Grade = z.infer<typeof gradeSchema>;
// A single no-op retry consists of two independently settled, attachment-only
// sessions. The outer trace describes the last session, but bills BOTH.
export const retrySchema = z.strictObject({
  reason: z.literal("unchanged"),
  target: text,
  first: z.strictObject({
    answer: z.string(),
    providerAnswer: z.string(),
    tools: z.array(toolSchema).min(2),
    usage: usageSchema,
    calls: z.literal(1),
    events: z.array(z.string()),
  }),
  lastUsage: usageSchema,
});
export const attemptSchema = z.strictObject({
  id,
  caseId: id,
  trial: z.int().positive(),
  status: z.enum(["complete", "timeout", "error", "interrupted"]),
  error: z.string().nullable(),
  elapsedMs: count,
  startedAt: z.iso.datetime(),
  answer: z.string(),
  providerAnswer: z.string().optional(),
  retry: retrySchema.optional(),
  callUsage: z.array(usageSchema).min(1).optional(),
  outcome: outcomeSchema.optional(),
  tools: z.array(toolSchema),
  usage: usageSchema.nullable(),
  calls: count,
  grade: gradeSchema.nullable(),
  verified: z.boolean(),
  events: z.array(z.string()),
  evidence: hash,
});
export type Attempt = z.infer<typeof attemptSchema>;
export const proposalSchema = z.strictObject({
  parent: hash,
  hash,
  path: text,
  diff: z.string().min(1),
  hypothesis: text,
});
export const manifestSchema = z.strictObject({
  version: z.literal(1),
  id,
  variant,
  split: id,
  identity: hash,
  task: text,
  trials: configSchema.shape.trials,
  timeoutMs: z.int().positive(),
  seed: count,
  measurement: configSchema.shape.measurement,
  objective: configSchema.shape.objective,
  runtime: text,
  verifier: hash,
  adapter: hash,
  base: hash,
  sourceHash: hash,
  proposal: proposalSchema.nullable(),
  // Pair association belongs to the sealed manifest. The workload identity
  // remains stable across preflight and independently run development arms.
  series: z.strictObject({ base: id, candidate: id, lock: hash }).optional(),
  cases: z
    .array(
      z.strictObject({
        id,
        group: id,
        source: z.string(),
        sourceHash: hash,
        labelsHash: hash,
      }),
    )
    .min(1),
});
export type Manifest = z.infer<typeof manifestSchema>;
export const runSchema = z.strictObject({
  manifest: manifestSchema,
  attempts: z.array(attemptSchema),
});
export type Run = z.infer<typeof runSchema>;
const totalsSchema = z.strictObject({
  attempts: count,
  verified: count,
  correct: count,
  citations: count,
  format: count,
  unsupported: count,
  abstained: count,
  timeouts: count,
  tokens: count.nullable(),
  perVerified: z.number().nonnegative().nullable(),
  calls: count,
  tools: count,
  elapsedMs: count,
});
export type Totals = z.infer<typeof totalsSchema>;
export const comparisonSchema = z.strictObject({
  version: z.literal(1),
  // Omitted only by comparison records predating the stable estimator.
  policy: z.literal(2).optional(),
  id,
  verdict: z.enum([
    "ship",
    "illustrative",
    "trade-off",
    "reject",
    "inconclusive",
  ]),
  reasons: z.array(z.string()),
  base: runSchema,
  candidate: runSchema,
  totals: z.strictObject({ base: totalsSchema, candidate: totalsSchema }),
  expected: z.int().positive(),
  savings: z.number().nullable(),
  interval: z.tuple([z.number(), z.number()]).nullable(),
  withoutLargest: z.number().nullable(),
  wins: count,
  ties: count,
  losses: count,
  regressions: z.array(id),
  improvements: z.array(id),
  pairs: z.array(
    z.strictObject({
      caseId: id,
      trial: z.int().positive(),
      base: attemptSchema.nullable(),
      candidate: attemptSchema.nullable(),
    }),
  ),
  reliability: z
    .strictObject({
      gain: z.number().nullable(),
      interval: z.tuple([z.number(), z.number()]).nullable(),
      tokenChange: z.number().nullable(),
      timeChange: z.number().nullable(),
    })
    .optional(),
});
export type Comparison = z.infer<typeof comparisonSchema>;

const envelope = { version: z.literal(1), command: z.string() };
export const cliEnvelopeSchema = z.union([
  z.strictObject({
    ...envelope,
    exitCode: z.union([z.literal(0), z.literal(1), z.literal(2)]),
    result: z.record(z.string(), z.unknown()),
  }),
  z.strictObject({
    ...envelope,
    exitCode: z.literal(2),
    error: z.strictObject({ message: z.string(), hint: z.string() }),
  }),
]);
