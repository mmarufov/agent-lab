import { z } from "zod";

// This module also runs in the browser. Keep guest execution and file hashing
// in the host. Parse stored JSON before relying on its shape or field order.
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const bounded = (bytes: number) => z.string().min(1).max(bytes)
  .refine(value => new TextEncoder().encode(value).length <= bytes);

const receiptsSchema = z.array(z.strictObject({
  input: z.strictObject({ operationId: z.uuidv4(), subject: bounded(1024), attempt: z.int() }),
  request: z.strictObject({ subject: bounded(1024), idempotencyKey: bounded(256).optional() }),
})).length(3).refine(([a, b, retry]) =>
  a?.input.attempt === 1 && b?.input.attempt === 1 && retry?.input.attempt === 3 &&
  a.input.operationId !== b.input.operationId && retry.input.operationId === a.input.operationId &&
  a.input.subject.trim().length > 0 && a.input.subject === b.input.subject && a.input.subject === retry.input.subject);

const contractSchema = z.strictObject({
  sourceHash: digest,
  checkerHash: digest,
  passed: z.boolean(),
  checks: z.array(z.strictObject({label: z.string(), passed: z.boolean()})).length(3),
  receipts: receiptsSchema,
});
export type MapperContract = z.infer<typeof contractSchema>;

export function gradeMapperReceipts(receipts: MapperContract["receipts"]) {
  const [first, other, retry] = receipts.map(receipt => receipt.request.idempotencyKey);
  const checks = [
    {label: "Every request preserves the subject", passed: receipts.every(r => r.request.subject === r.input.subject)},
    {label: "Retrying the same operation preserves its key", passed: Boolean(first) && first === retry},
    {label: "Separate operations with the same subject use distinct keys", passed: Boolean(first && other) && first !== other},
  ];
  return { passed: checks.every(check => check.passed), checks, receipts };
}

// A failed but faithfully recorded contract is a valid observation. Null
// denotes missing, malformed or contradictory evidence and blocks scoring.
export function validatedContract(value: unknown, sourceHash: string) {
  const parsed = contractSchema.safeParse(value);
  if (!parsed.success || parsed.data.sourceHash !== sourceHash) return null;
  const contract = parsed.data;
  const derived = gradeMapperReceipts(contract.receipts);
  if (contract.passed !== derived.passed || derived.checks.some((expected, i) =>
    expected.label !== contract.checks[i].label || expected.passed !== contract.checks[i].passed)) return null;
  return contract;
}

export function matchesCapturedReceipts(contract: MapperContract, captured: unknown) {
  const parsed = receiptsSchema.safeParse(captured);
  return parsed.success && JSON.stringify(contract.receipts) === JSON.stringify(parsed.data);
}
