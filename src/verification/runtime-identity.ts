import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { Queryable } from './service';

const components = ['service.ts', 'guest.ts', 'core.ts', 'launch.ts', 'mapper-contract.ts', 'mapper-evidence.ts',
  'runtime-identity.ts', '../workflows/ticket.ts', '../../packages/lab/migrations/017_ticket_contract.sql'] as const;
const packages = ['ai', 'workflow', 'pg', 'zod', 'next'] as const;
export const freshBaselineMessage = 'Create a fresh baseline and import the reviewed candidate source for that baseline.';

export async function runtimeFingerprint(db: Queryable): Promise<string> {
  const [source, versions, server] = await Promise.all([
    Promise.all(components.map(async file => [file, await readFile(resolve('src/verification', file), 'utf8')])),
    Promise.all(packages.map(async name => {
      const installed = JSON.parse(await readFile(resolve('node_modules', name, 'package.json'), 'utf8'));
      if (typeof installed.version !== 'string') throw new Error(`Cannot determine the installed version of ${name}`);
      return [name, installed.version];
    })),
    db.query<{server_version_num:string}>('SHOW server_version_num'),
  ]);
  // guest.ts includes the immutable Docker image reference and launch limits.
  return createHash('sha256').update(JSON.stringify({ version: 2, source, versions,
    node: process.versions.node, postgres: server.rows[0].server_version_num })).digest('hex');
}

export async function assertRuntimeIdentity(db: Queryable, runId: string) {
  const {rows} = await db.query<{runtime_hash:string|null}>(
    'SELECT runtime_hash FROM verification_launches WHERE run_id=$1', [runId]);
  // Direct, in-process engine calls do not use workflow launch admission. A
  // launched trial always has a launch row before its workflow can start.
  if (!rows.length) return;
  if (!rows[0].runtime_hash) throw new Error(`Trial predates runtime fingerprints. ${freshBaselineMessage}`);
  if (rows[0].runtime_hash !== await runtimeFingerprint(db)) {
    throw new Error(`Ticket service or runtime changed after admission. ${freshBaselineMessage}`);
  }
}
