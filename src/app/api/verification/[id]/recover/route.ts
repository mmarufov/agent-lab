import { localHandler, validId, type RunContext } from "@/lib/server/verification-http";
import { response } from "@/lib/server/http";
import { recoverVerification } from "@/verification/core";
import { verificationPool } from "@/verification/store";

export function POST(request: Request, context: RunContext) {
  return localHandler(request, true, async () => {
    const run = await recoverVerification(verificationPool(), await validId(context));
    return run ? response(run) : response({ error: { message: "Trial not found" } }, 404);
  });
}
