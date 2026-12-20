import { execFile } from "node:child_process";
import { dirname } from "node:path";

// The host verifier consumes the private rubric and potentially several
// megabytes of tool output. Drain both pipes concurrently, bound its runtime
// and surface the failure separately from a guest timeout. Never retry it.
export function runVerifier(
  checker: string,
  input: string,
  signal: AbortSignal,
  timeout = 10_000,
): Promise<string> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    let writeError: Error | undefined;
    const child = execFile(
      process.execPath,
      [checker],
      {
        env: { NODE_ENV: "production" },
        cwd: dirname(checker),
        timeout,
        killSignal: "SIGKILL",
        maxBuffer: 1024 * 1024,
        signal,
        encoding: "utf8",
      },
      (error, stdout) => {
        if (signal.aborted) return reject(signal.reason);
        if (error?.killed && error.signal === "SIGKILL")
          return reject(
            new Error("Host verifier timed out after " + timeout + " ms"),
          );
        if (error || writeError) return reject(error ?? writeError);
        resolve(stdout);
      },
    );
    child.stdin!.on("error", (e) => {
      writeError = e;
    });
    child.stdin!.end(input);
  });
}
