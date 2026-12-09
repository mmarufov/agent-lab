import { snapshotStream } from "@agent-lab/lab/stream";
import { localHandler,validId,type RunContext } from "@/lib/server/verification-http";
import { failure } from "@/lib/server/http";
import { detail } from "@/verification/launch";
import { verificationPool } from "@/verification/store";
export function GET(request: Request, context: RunContext) {
  return localHandler(request,false,async () => {
    const id = await validId(context);
    const load = () => detail(verificationPool(),id);
    const initial = await load();
    if (!initial) return failure("Trial not found.",404);
    const stream = snapshotStream({initial,load,signal:request.signal,settled:value=>value?.run.status !== "running"});
    return new Response(stream,{headers:{"Content-Type":"text/event-stream","Cache-Control":"no-store, no-transform"}});
  });
}
