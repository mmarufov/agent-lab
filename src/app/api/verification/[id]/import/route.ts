import { randomUUID } from "node:crypto";
import { z } from "zod";
import { response } from "@/lib/server/http";
import { localHandler, readInput, validId, type RunContext } from "@/lib/server/verification-http";
import { getVerificationRun } from "@/verification/core";
import { GUEST_SOURCE_LIMIT } from "@/verification/guest";
import { InputError } from "@/verification/proposals";
import { diffTicketTool } from "@/verification/repair";
import { verificationPool } from "@/verification/store";

export function POST(request: Request, context: RunContext) {
  return localHandler(request,true,async () => {
    const runId = await validId(context);
    const {source} = z.object({source:z.string().min(1).max(GUEST_SOURCE_LIMIT)}).strict().parse(await readInput(request));
    if (Buffer.byteLength(source) > GUEST_SOURCE_LIMIT) throw new InputError("The candidate exceeds the guest limit.");
    const pool = verificationPool();
    const run = await getVerificationRun(pool,runId);
    if (run?.variant !== "baseline" || run.status !== "failed") throw new InputError("Choose a baseline with a failed assertion.");
    const original = await pool.query<{source:string}>("SELECT source FROM verification_launches WHERE run_id=$1",[runId]);
    if (!original.rows.length) throw new InputError("The original source snapshot is unavailable.");
    const id = randomUUID();
    await pool.query(`INSERT INTO verification_proposals(id,run_id,status,source,diff,model)
      VALUES ($1,$2,'proposed',$3,$4,'Imported source')`,[id,runId,source,diffTicketTool(original.rows[0].source,source)]);
    return response({id},201);
  });
}
