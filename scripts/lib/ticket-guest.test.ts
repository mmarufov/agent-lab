import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { buildTicketRequest, GUEST_IMAGE, readBaselineSource } from '../../src/verification/guest';
import { checkMapperContract } from '../../src/verification/mapper-contract';
import { diffTicketTool, proposeRepair } from '../../src/verification/repair';

const input = { operationId: 'demo-op', subject: 'My receipt', attempt: 1 };

it('rejects invalid input and cancellation before allocating a guest', async () => {
  await expect(buildTicketRequest('module.exports = () => ({})', { ...input, attempt: 0 })).rejects.toThrow('Invalid');
  await expect(buildTicketRequest('', input)).rejects.toThrow('Invalid');
  await expect(buildTicketRequest('code', input, AbortSignal.abort())).rejects.toThrow();
  await expect(proposeRepair({source:'', evidence:'failure'})).rejects.toThrow('Invalid');
});

it('renders a unified diff targeting only the editable ticket mapper', () => {
  const diff = diffTicketTool('old\n', 'new');
  expect(diff).toEqual('--- a/fixtures/verification/ticket-tool.cjs\n+++ b/fixtures/verification/ticket-tool.cjs\n@@ -1,1 +1,1 @@\n-old\n+new\n\\ No newline at end of file\n');
});

// Integration job opt-in. Its setup command pulls the pinned image once. A
// missing image or daemon in that job is a failure, never a skipped assertion.
describe.runIf(process.env.AGENT_LAB_DOCKER_TESTS === '1')('isolated ticket mapper', () => {
  it('independently detects per-attempt and constant keys on held-out operations', async () => {
    const changing = await checkMapperContract('module.exports = ({subject,operationId,attempt}) => ({subject,idempotencyKey:operationId + attempt})');
    expect(changing.checks.map(c => c.passed)).toEqual([true, false, true]);
    const constant = await checkMapperContract('module.exports = ({subject}) => ({subject,idempotencyKey:subject})');
    expect(constant.checks.map(c => c.passed)).toEqual([true, true, false]);
  }, 30_000);

  it('executes the baseline and validates all request fields at the host boundary', async () => {
    expect(await buildTicketRequest(await readBaselineSource(), input)).toEqual({subject: input.subject});
    await expect(buildTicketRequest('module.exports = () => ({subject:"x", status:"passed"})', input)).rejects.toThrow('invalid ticket');
    await expect(buildTicketRequest('module.exports = () => ({subject:"x", idempotencyKey:42})', input)).rejects.toThrow('invalid ticket');
  }, 20_000);

  it('runs without host credentials, host mounts, writable root or an external network interface', async () => {
    const source = `module.exports = () => {
      const fs = process.getBuiltinModule('fs');
      const os = process.getBuiltinModule('os');
      return { subject: JSON.stringify({uid:process.getuid(), interfaces:Object.keys(os.networkInterfaces()),
        verifier:fs.existsSync('/workspace/src/verification'), env:process.env.AGENT_LAB_GUEST_SENTINEL,
        rootReadOnly:fs.readFileSync('/proc/mounts','utf8').split('\\n').some(l => {const c=l.split(' ');return c[1]==='/'&&c[3].split(',').includes('ro')})}) };
    };`;
    const old = process.env.AGENT_LAB_GUEST_SENTINEL;
    process.env.AGENT_LAB_GUEST_SENTINEL = 'host-only';
    try {
      const result = await buildTicketRequest(source, input);
      expect(JSON.parse(result.subject)).toEqual({ uid: 65534, interfaces: ['lo'], verifier: false, rootReadOnly: true });
    } finally {
      if (old === undefined) delete process.env.AGENT_LAB_GUEST_SENTINEL;
      else process.env.AGENT_LAB_GUEST_SENTINEL = old;
    }
  }, 15_000);

  it('enforces the output cap, cancels active work and removes its containers', async () => {
    const inventory = () => execFileSync('docker', ['ps', '-aq', '--filter', `ancestor=${GUEST_IMAGE}`,
      '--filter', 'label=agent-lab=ticket-guest', '--filter', `label=agent-lab.owner=${process.pid}`], {encoding:'utf8'}).trim();
    // Compare only containers that this test owns; other runs may execute concurrently.
    const initial = new Set(inventory().split('\n'));
    await expect(buildTicketRequest('module.exports = () => ({subject:"X".repeat(20000)})', input)).rejects.toThrow('output limit');
    const controller = new AbortController();
    const pending = buildTicketRequest('module.exports = () => new Promise(() => {setInterval(() => {},1000)})', input, controller.signal);
    const timer = setTimeout(() => controller.abort(), 600);
    try { await expect(pending).rejects.toThrow(); }
    finally { clearTimeout(timer); }
    expect(inventory().split('\n').filter(id => id && !initial.has(id))).toEqual([]);
  }, 20_000);
});

it("preserves the authored TypeScript mapper and shows a review-only CommonJS diff", async () => {
  const { readTicketTool } = await import("../../src/verification/tool-file");
  const { source, toolPath, originalSource } = await readTicketTool("examples/support-ticket/tool.ts");
  expect(toolPath).toBe("examples/support-ticket/tool.ts");
  expect(originalSource).toContain("export = makeTicketRequest");
  expect(source).toContain("module.exports = makeTicketRequest");
  expect(source).not.toContain("import type");
  const diff = diffTicketTool(source, "replacement", toolPath);
  expect(diff).toContain("Review only");
  expect(diff).toContain(toolPath);
  expect(diff).not.toContain("fixtures/verification");
  expect(diffTicketTool("old", "new", "custom.cjs")).toContain("+++ b/custom.cjs");
});
