import { readTicketTool } from '../src/verification/tool-file';
import { createHash } from 'node:crypto';
import { parseArgs } from 'node:util';
import { createPool } from '@agent-lab/lab/database';
import { checkMapperContract } from '../src/verification/mapper-contract';

async function main() {
  const {values} = parseArgs({ options: {tool:{type:'string'}, proposal:{type:'string'}} });
  if (Boolean(values.tool) === Boolean(values.proposal)) throw new Error('Select --proposal <uuid> or --tool <file.cjs>');
  let source: string;
  if (values.tool) source = (await readTicketTool(values.tool)).source;
  else {
    const pool = createPool();
    try {
      const result = await pool.query<{source:string}>("SELECT source FROM verification_proposals WHERE id=$1 AND status='proposed'", [values.proposal]);
      if (!result.rows[0]) throw new Error('Completed proposal not found');
      source = result.rows[0].source;
    } finally { await pool.end(); }
  }
  const result = await checkMapperContract(source);
  const sourceHash = createHash('sha256').update(source).digest('hex');
  console.log(JSON.stringify({ proposalId: values.proposal, sourceHash, ...result }, null, 2));
  process.exitCode = result.passed ? 0 : 1;
}
void main().catch(error => { console.error(error instanceof Error ? error.message : error); process.exitCode = 2; });
