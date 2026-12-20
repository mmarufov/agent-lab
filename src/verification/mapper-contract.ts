import { randomUUID } from "node:crypto";
import { gradeMapperReceipts } from "./mapper-evidence";
import { buildTicketRequest, type TicketInput } from "./guest";

// A, B, then a late retry of A. The proposal model never gets these probes.
export async function checkMapperContract(source: string, signal?: AbortSignal) {
  const subject = "Invoice copy " + randomUUID();
  const operationId = randomUUID();
  const cases: TicketInput[] = [
    { operationId, subject, attempt: 1 },
    { operationId: randomUUID(), subject, attempt: 1 },
    { operationId, subject, attempt: 3 },
  ];
  const receipts = [];
  for (const input of cases) receipts.push({input, request: await buildTicketRequest(source, input, signal)});
  return gradeMapperReceipts(receipts);
}
