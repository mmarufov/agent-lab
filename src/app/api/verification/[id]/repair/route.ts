import { localHandler,validId,type RunContext } from "@/lib/server/verification-http";
import { response } from "@/lib/server/http";
import { generateProposal } from "@/verification/proposals";
import { verificationPool } from "@/verification/store";

export function POST(request: Request, context: RunContext) {
  return localHandler(request,true,async () => response(await generateProposal(verificationPool(),await validId(context))));
}
