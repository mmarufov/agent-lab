import { buildTicketRequest, type TicketInput } from './guest';

// These operation IDs and attempts are only supplied at execution time. The
// model that proposes the repair receives the failing baseline's evidence.
const subject = 'Invoice copy for account 2487';
const cases: TicketInput[] = [
  {operationId: '618236f1-c4ce-44a5-8209-096fe401c9b9', subject, attempt: 1},
  {operationId: '618236f1-c4ce-44a5-8209-096fe401c9b9', subject, attempt: 3},
  {operationId: '93b9aaa6-04e6-4460-b4ad-65fe6568bad7', subject, attempt: 1},
];

export async function checkMapperContract(source: string, signal?: AbortSignal) {
  const receipts = [];
  for (const input of cases) receipts.push({input, request: await buildTicketRequest(source, input, signal)});
  const [first, retry, other] = receipts.map(receipt => receipt.request.idempotencyKey);
  const checks = [
    {label: 'Every request preserves the subject', passed: receipts.every(r => r.request.subject === r.input.subject)},
    {label: 'Retrying the same operation preserves its key', passed: Boolean(first) && first === retry},
    {label: 'Separate operations with the same subject use distinct keys', passed: Boolean(first && other) && first !== other},
  ];
  return { passed: checks.every(check => check.passed), checks, receipts };
}
