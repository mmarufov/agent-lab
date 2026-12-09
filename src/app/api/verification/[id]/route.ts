import { localHandler,validId,type RunContext } from "@/lib/server/verification-http";
import { failure,response } from "@/lib/server/http";
import { detail } from "@/verification/launch";
import { verificationPool } from "@/verification/store";

export function GET(request: Request, context: RunContext) {
  return localHandler(request,false,async () => {
    const record = await detail(verificationPool(),await validId(context));
    return record ? response(record) : failure("Trial not found.",404);
  });
}
