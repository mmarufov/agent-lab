import { localHandler,readInput } from "@/lib/server/verification-http";
import { response } from "@/lib/server/http";
import { listVerificationRuns } from "@/verification/core";
import { launch } from "@/verification/launch";
import { verificationPool } from "@/verification/store";

export const dynamic = "force-dynamic";
export function GET(request: Request) {
  return localHandler(request,false,async () => response({runs:await listVerificationRuns(verificationPool())}));
}
export function POST(request: Request) {
  return localHandler(request,true,async () => response(await launch(verificationPool(),await readInput(request)),202));
}
