import { z } from "zod";
import { InputError } from "@/verification/proposals";
import { guard, failure } from "./http";

export type RunContext = {params: Promise<{id:string}>};
export async function validId(context: RunContext) {
  return z.uuid().parse((await context.params).id);
}
export async function localHandler(request: Request, mutate: boolean, fn: () => Promise<Response>) {
  const denied = guard(request,mutate);
  if (denied) return denied;
  try { return await fn(); }
  catch (error) {
    if (error instanceof InputError || error instanceof SyntaxError) return failure(error.message,400);
    if (error instanceof z.ZodError) return failure(error.issues.map(issue => issue.message).join(". "),400);
    console.error("Verification request failed",error);
    return failure("Local verification failed. Check the database and workflow server logs.",503);
  }
}
export async function readInput(request: Request) {
  const reader = request.body?.getReader();
  if (!reader) throw new InputError("Expected a JSON body.");
  const chunks: Uint8Array[] = [];
  let length = 0;
  for (;;) {
    const part = await reader.read();
    if (part.done) break;
    length += part.value.length;
    if (length > 32_768) {
      await reader.cancel();
      throw new InputError("Request exceeds 32 KiB.");
    }
    chunks.push(part.value);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}
