import { execFile, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

const docker = promisify(execFile);
// OCI manifest index for the official multi-platform node:24-slim image.
export const GUEST_IMAGE = 'node@sha256:a5f4366e834695d5f363b920c104953a535d3a9864d1bdf74566a0ebe01daee5';
export const GUEST_SOURCE_LIMIT = 8192;
export const TOOL_PATH = 'fixtures/verification/ticket-tool.cjs';

export interface TicketInput {
  operationId: string;
  subject: string;
  attempt: number;
}
export interface TicketRequest {
  subject: string;
  idempotencyKey?: string;
}

export function readBaselineSource() {
  return readFile(path.join(process.cwd(), TOOL_PATH), 'utf8');
}

// This program executes only inside a fresh container. The host treats every byte
// of its stdout as untrusted, including messages emitted directly by the candidate.
const guestMain = `
const fs = require('node:fs');
const { source, input } = JSON.parse(fs.readFileSync(0, 'utf8'));
const guest = { exports: {} };
new Function('module', 'exports', source)(guest, guest.exports);
Promise.resolve(guest.exports(input)).then(result => process.stdout.write(JSON.stringify(result)));
`;

function validText(value: unknown, maximum: number): value is string {
  return typeof value === 'string' && value.length > 0 && Buffer.byteLength(value) <= maximum;
}

function parseRequest(output: string): TicketRequest {
  const request = JSON.parse(output);
  if (!request || typeof request !== 'object' || Array.isArray(request)
    || Object.keys(request).some(key => !['subject', 'idempotencyKey'].includes(key))
    || !validText(request.subject, 1024)
    || (request.idempotencyKey !== undefined && !validText(request.idempotencyKey, 256))) {
    throw new Error('Guest returned an invalid ticket request');
  }
  return request;
}

function execute(endpoint: string, name: string, payload: string, signal: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn('docker', ['--host', endpoint, 'start', '-a', '-i', name], { stdio: 'pipe', signal });
    let bytes = 0;
    const output: Buffer[] = [];
    const diagnostic: Buffer[] = [];
    function bounded(chunk: Buffer) {
      bytes += chunk.length;
      if (bytes <= 16_384) return true;
      child.kill('SIGKILL');
      reject(new Error('Guest exceeded the output limit'));
      return false;
    }
    child.stdout.on('data', (chunk: Buffer) => { if (bounded(chunk)) output.push(chunk); });
    child.stderr.on('data', (chunk: Buffer) => { if (bounded(chunk)) diagnostic.push(chunk); });
    child.once('error', reject);
    child.stdin.on('error', (error: NodeJS.ErrnoException) => { if (error.code !== 'EPIPE') reject(error); });
    child.once('close', code => {
      if (code === 0) resolve(Buffer.concat(output).toString());
      else reject(new Error(`Guest failed (exit ${code}): ${Buffer.concat(diagnostic).toString().slice(0, 500)}`));
    });
    child.stdin.end(payload);
  });
}

export async function buildTicketRequest(source: string, input: TicketInput, signal?: AbortSignal): Promise<TicketRequest> {
  signal?.throwIfAborted();
  if (!validText(source, GUEST_SOURCE_LIMIT) || !validText(input.subject, 1024)
    || !validText(input.operationId, 256) || !Number.isSafeInteger(input.attempt) || input.attempt < 1) {
    throw new Error('Invalid ticket guest input');
  }
  const endpoint = process.env.DOCKER_HOST || (await docker('docker',
    ['context', 'inspect', '--format', '{{.Endpoints.docker.Host}}'], { timeout: 5000, maxBuffer: 1024 })).stdout.trim();
  if (!endpoint.startsWith('unix:///')) throw new Error('The offline guest requires a local Docker socket');
  const name = `agent-lab-ticket-${randomUUID()}`;
  // Create first so the controller owns the exact container it must clean up,
  // even when cancellation arrives before the attached process starts. The guest
  // deadline and Docker auto-removal also survive controller shutdown after start.
  try {
    await docker('docker', ['--host', endpoint, 'create', '--rm', '--pull=never', '--name', name, '--label', 'agent-lab=ticket-guest', '--label', `agent-lab.owner=${process.pid}`,
      '--network=none', '--read-only', '--cap-drop=ALL', '--security-opt=no-new-privileges',
      '--user=65534:65534', '--pids-limit=32', '--cpus=0.5', '--memory=96m', '--memory-swap=96m',
      '--log-driver=none', '--interactive', GUEST_IMAGE, 'timeout', '-s', 'KILL', '6s', 'node', '--max-old-space-size=32',
      '--input-type=commonjs', '-e', guestMain], { timeout: 10_000, maxBuffer: 8192 });
  } catch (error) {
    await docker('docker', ['--host', endpoint, 'rm', '-f', name], { timeout: 5000 }).catch(() => {});
    throw new Error(`Cannot create the ticket guest. Start local Docker and pull ${GUEST_IMAGE}.`, { cause: error });
  }
  try {
    const timeout = AbortSignal.timeout(5000);
    const deadline = signal ? AbortSignal.any([signal, timeout]) : timeout;
    deadline.throwIfAborted();
    const output = await execute(endpoint, name, JSON.stringify({ source, input }), deadline);
    return parseRequest(output);
  } finally {
    // Removing a live container force-stops its whole PID namespace.
    await docker('docker', ['--host', endpoint, 'rm', '-f', name], { timeout: 5000, maxBuffer: 8192 })
      .catch((error: Error & {stderr?: string}) => {
        if (!/No such container|removal of container .* is already in progress/.test(error.stderr ?? '')) throw error;
      });
  }
}
