// Only the host owns the calendar, including the credentials and write journal.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { appendFileSync } from "node:fs";
import { join } from "node:path";

export async function launch(python, raw, signal, initial) {
  const proc = spawn(
    python,
    ["-IBu", fileURLToPath(new URL("calendar.py", import.meta.url))],
    {
      cwd: raw,
      env: {
        HOME: raw,
        TMPDIR: raw,
        LANG: "en_US.UTF-8",
        PATH: "/usr/bin:/bin",
      },
      stdio: "pipe",
    },
  );
  const closed = once(proc, "close").then(
    ([code]) => code,
    () => -1,
  );
  proc.stderr.on("data", (chunk) =>
    appendFileSync(join(raw, "calendar-stderr"), chunk, { mode: 0o600 }),
  );
  proc.stdin.on("error", () => {});
  const lines = createInterface({ input: proc.stdout })[Symbol.asyncIterator]();
  const stop = () => proc.kill("SIGKILL");
  const timer = setTimeout(stop, 5000);
  signal.addEventListener("abort", stop, { once: true });
  let last = Promise.resolve();
  const request = (op) => {
    const pending = last.then(async () => {
      proc.stdin.write(JSON.stringify(op) + "\n");
      const { done, value } = await lines.next();
      if (done) throw Error("No calendar reply. Inspect calendar-stderr.");
      return JSON.parse(value);
    });
    last = pending.catch(() => {});
    return pending;
  };
  const close = async () => {
    signal.removeEventListener("abort", stop);
    proc.stdin.end();
    const deadline = setTimeout(stop, 3000);
    const code = await closed;
    clearTimeout(deadline);
    if (code !== 0) throw Error("CalDAV service failed.");
  };
  try {
    const start = await request({ op: "init", events: initial });
    if (!start.ok) throw Error(start.error);
    const before = await request({ op: "snapshot" });
    return { before, request, close };
  } catch (e) {
    stop();
    signal.removeEventListener("abort", stop);
    throw e;
  } finally {
    clearTimeout(timer);
  }
}
