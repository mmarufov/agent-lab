import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { response } from "@/lib/server/http";
import { localHandler, readInput, validId, type RunContext } from "@/lib/server/verification-http";
import { getVerificationRun } from "@/verification/core";
import { GUEST_SOURCE_LIMIT } from "@/verification/guest";
import { InputError } from "@/verification/proposals";
import { diffTicketTool } from "@/verification/repair";
import { toolMetadata } from "@/verification/types";
import { verificationPool } from "@/verification/store";

export function POST(request: Request, context: RunContext) {
  return localHandler(request,true,async () => {
    const runId = await validId(context);
    const {source, toolPath, originalSource} = z.object({...toolMetadata, source:z.string().min(1).max(GUEST_SOURCE_LIMIT)}).strict().parse(await readInput(request));
    if (Buffer.byteLength(source) > GUEST_SOURCE_LIMIT) throw new InputError("The candidate exceeds the guest limit.");
    const pool = verificationPool();
    const run = await getVerificationRun(pool,runId);
    if (run?.variant !== "baseline" || !["failed", "passed"].includes(run.status)) throw new InputError("Choose a completed, graded baseline.");
    const original = await pool.query<{source:string;tool_path:string|null;runtime_hash:string|null}>("SELECT source,tool_path,runtime_hash FROM verification_launches WHERE run_id=$1",[runId]);
    if (!original.rows.length) throw new InputError("The original source snapshot is unavailable.");
    const baseline = original.rows[0];
    if (!baseline.runtime_hash || createHash("sha256").update(baseline.source).digest("hex") !== run.sourceHash)
      throw new InputError("Baseline lacks a verified source or runtime. Create a fresh baseline.");
    const id = randomUUID();
    await pool.query(`INSERT INTO verification_proposals(id,run_id,status,source,diff,model,tool_path,original_source)
      VALUES ($1,$2,'proposed',$3,$4,'Imported source',$5,$6)`,[id,runId,source,
        diffTicketTool(baseline.source,source,baseline.tool_path ?? "submitted-tool.cjs"),
        toolPath ?? "submitted-tool.cjs",originalSource ?? source]);
    return response({id},201);
  });
}
