import { isUtf8 } from "node:buffer";
import { spawn } from "node:child_process";
import { dirname } from "node:path";

// Drain both pipes while writing large private rubrics. Bound memory, elapsed
// time and diagnostics separately from guest execution. A failed grade never
// retries an action or forwards the verifier's own stderr to the terminal.
export function runVerifier(
  checker: string,
  input: string,
  signal: AbortSignal,
  timeout = 10_000,
): Promise<string> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["--max-old-space-size=384", checker], {
      env: { NODE_ENV: "production" },
      cwd: dirname(checker),
      detached: true,
      stdio: "pipe",
    });
    const output: Buffer[] = [];
    let failure: Error | undefined;
    const reap = () => {
      if (!child.pid) return;
      try { process.kill(-child.pid, "SIGKILL"); } catch { /* Group already exited. */ }
    };
    const stop = (error: Error) => {
      failure ??= error;
      reap();
    };
    const cancel = () => stop(signal.reason);
    signal.addEventListener("abort", cancel, { once: true });
    const timer = setTimeout(
      () => stop(Error("Host verifier timed out after " + timeout + " ms")), timeout,
    );
    for (const stream of [child.stdout, child.stderr]) {
      let bytes = 0;
      stream.on("error", stop);
      stream.on("data", (chunk: Buffer) => {
        if (failure) return;
        bytes += chunk.length;
        if (bytes > 1024 * 1024) stop(Error("Host verifier exceeded 1 MiB maxBuffer."));
        else if (stream === child.stdout) output.push(chunk);
      });
    }
    child.once("error", stop);
    // A helper inheriting the pipes must not keep the command alive after
    // the verifier has exited, even when the verifier itself succeeded.
    child.once("exit", reap);
    child.once("close", code => {
      clearTimeout(timer);
      signal.removeEventListener("abort", cancel);
      if (failure || code !== 0) return reject(failure ?? Error("Host verifier failed."));
      const bytes = Buffer.concat(output);
      if (!isUtf8(bytes)) return reject(Error("Host verifier stdout must be valid UTF-8."));
      resolve(bytes.toString("utf8"));
    });
    child.stdin.on("error", stop);
    child.stdin.end(input);
  });
}
