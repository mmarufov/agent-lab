import { spawn } from "node:child_process";
import type { Adapter } from "./run";
import type { Guest } from "./sandbox";
import type { Trace } from "./trace";
import { hostScope } from "./host";

// This process contains failures, NOT hostile code. Only explicitly approved
// host modules get here. Keep the IPC entry point self-contained so the single
// file distribution and the checkout execute identical code.
const worker = String.raw`
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
const pending = new Map();
let plugin, next = 0, signal;
process.once('disconnect', () => {
  // The launcher can disappear without a normal cancellation (e.g. a closed
  // terminal). Reap helpers in this dedicated process group before exiting.
  try { process.kill(-process.pid, 'SIGKILL'); } catch { process.exit(1); }
});
process.on('message', async msg => {
  if (msg.op === 'reply') {
    const pair = pending.get(msg.id);
    pending.delete(msg.id);
    if (pair) msg.failed ? pair.reject(Error('Guest failed')) : pair.resolve(msg.result);
    return;
  }
  try {
    let result;
    if (msg.op === 'doctor') {
      if (createHash('sha256').update(readFileSync(msg.file)).digest('hex') !== msg.expected)
        throw Error('Changed adapter');
      plugin = await import(pathToFileURL(msg.file).href);
      if (typeof plugin.invoke !== 'function') throw Error('Invalid adapter');
      result = { runtime: await plugin.doctor(msg.root, msg.settings, msg.base), preload: typeof plugin.preload === 'function' };
    } else {
      signal = new AbortController();
      const execute = guest => new Promise((resolve, reject) => {
        const id = ++next;
        pending.set(id, { resolve, reject });
        process.send({ op:'guest', id, guest });
      });
      result = await plugin[msg.op]({ ...msg.input, signal: signal.signal, execute });
    }
    if (Buffer.byteLength(JSON.stringify(result ?? null)) > 32 * 1024 * 1024) throw Error('Large response');
    process.send({ op:'done', result });
  } catch {
    process.send({ op:'failed' });
  }
});
`;

type Invoke = Parameters<Adapter["invoke"]>[0];
type Load = Parameters<NonNullable<Adapter["preload"]>>[0];

export async function loadHost(file: string, expected: string, timeout: number,
  args: Parameters<Adapter["doctor"]>) {
  const scope = hostScope.getStore();
  if (!scope) throw Error("Missing command lifetime.");
  const child = spawn(process.execPath, ["--max-old-space-size=384", "--input-type=module", "-e", worker], {
    detached: true,
    env: { PATH: process.env.PATH, LANG: "en_US.UTF-8", NODE_ENV: "production" },
    stdio: ["ignore", "ignore", "ignore", "ipc"],
  });
  let closed = false;
  let crash: (() => void) | undefined;
  const close = () => {
    if (closed) return;
    closed = true;
    if (child.pid) {
      try { process.kill(-child.pid, "SIGKILL"); } catch { /* already reaped */ }
    }
    if (child.connected) child.disconnect();
    scope.dispose.delete(close);
  };
  scope.dispose.add(close);
  child.on("error", () => { close(); crash?.(); });
  child.once("exit", () => { close(); crash?.(); });
  child.once("disconnect", () => { close(); crash?.(); });

  function request<T>(op: "doctor" | "invoke" | "preload", input?: Invoke | Load) {
    if (closed) throw Error("Adapter worker stopped. Review the run before retrying.");
    const signal = input?.signal;
    signal?.throwIfAborted();
    return new Promise<T>((resolve, reject) => {
      const session = new AbortController();
      const pending = new Set<Promise<void>>();
      let settled = false;
      const stop = (reason: string) => {
        if (settled) return;
        settled = true;
        cleanup();
        close();
        session.abort();
        void Promise.allSettled(pending).then(() => reject(Error(reason)));
      };
      const cancel = () => stop("interrupted");
      const timer = setTimeout(() => stop("timeout"), timeout);
      const cleanup = () => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", cancel);
        child.off("message", receive);
        crash = undefined;
      };
      const failed = () => stop("Approved host adapter failed during " + op + ". Check the reviewed code and runtime.");
      const send = (message: object) => {
        if (settled) return;
        if (child.connected) child.send(message, err => { if (err) failed(); });
        else failed();
      };
      const receive = (msg: { op: string; id: number; guest: Guest; result: T }) => {
        if (msg.op === "guest" && input && "execute" in input) {
          if (pending.size) return failed();
          const task = input.execute(msg.guest, session.signal).then(
            result => send({ op: "reply", id: msg.id, result }),
            () => send({ op: "reply", id: msg.id, failed: true }),
          );
          pending.add(task);
          void task.finally(() => pending.delete(task));
        } else if (msg.op === "done" && !pending.size) {
          settled = true;
          cleanup();
          resolve(msg.result);
        } else {
          failed();
        }
      };
      crash = failed;
      signal?.addEventListener("abort", cancel, { once: true });
      child.on("message", receive);
      send(op === "doctor" ? { op, file, expected, root: args[0], settings: args[1], base: args[2] } : {
        op, input: { ...input, signal: undefined, execute: undefined },
      });
    });
  }
  const info = await request<{ runtime: string; preload: boolean }>("doctor");
  if (typeof info.runtime !== "string" || !info.runtime.trim() || info.runtime.length > 65536)
    throw Error("Invalid adapter runtime identity.");
  const plugin: Adapter = {
    stopped: () => closed,
    doctor: async () => info.runtime,
    invoke: input => request<Trace>("invoke", input),
    ...(info.preload && { preload: (input: Load) => request<void>("preload", input) }),
  };
  return plugin;
}
