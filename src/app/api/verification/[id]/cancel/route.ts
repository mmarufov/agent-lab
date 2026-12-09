import { localHandler,validId,type RunContext } from "@/lib/server/verification-http";
import { response } from "@/lib/server/http";
import { cancel } from "@/verification/launch";
import { verificationPool } from "@/verification/store";

export function POST(request: Request, context: RunContext) {
  return localHandler(request,true,async () => response(await cancel(verificationPool(),await validId(context))));
}
