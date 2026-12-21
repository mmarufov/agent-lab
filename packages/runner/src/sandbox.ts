import { isUtf8 } from "node:buffer";
import { spawn, execFileSync } from "node:child_process";
import { realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";

export type Guest = {
  cwd: string;
  home: string;
  entry: string;
  args?: string[];
  stdin?: string;
  read?: string[];
  helpers?: string[];
  port?: number;
  /** Private IPC for Node helpers in an isolated home, macOS only. */
  localSockets?: boolean;
};
export const dockerImage = "node@sha256:a5f4366e834695d5f363b920c104953a535d3a9864d1bdf74566a0ebe01daee5";
export function sandboxIdentity() {
  if (process.platform === "darwin") {
    execFileSync("/usr/bin/sandbox-exec", [
      "-p",
      "(version 1)(allow default)",
      "/usr/bin/true",
    ]);
    return "macOS sandbox-exec " + process.version;
  }
  if (process.platform !== "linux")
    throw Error("Use macOS or Linux with Docker.");
  try {
    return execFileSync(
      "docker",
      ["image", "inspect", "--format", "{{.Id}}", dockerImage],
      { stdio: "pipe", timeout: 10_000, killSignal: "SIGKILL" },
    )
      .toString()
      .trim();
  } catch {
    throw Error("Start Docker and run docker pull " + dockerImage);
  }
}
function command(g: Guest, container: string, image: string, timeoutMs: number) {
  if (process.platform === "linux") {
    if (g.port || g.read?.length || g.helpers?.length || g.localSockets)
      throw Error("This adapter requires macOS sandbox-exec.");
    return [
      "docker",
      "run",
      "--rm",
      "--pull=never",
      "--name",
      container,
      "-i",
      "--network=none",
      "--log-driver=none",
      "--read-only",
      "--user=65534:65534",
      "--cap-drop=ALL",
      "--security-opt=no-new-privileges",
      "--pids-limit=32",
      "--memory=256m",
      "--cpus=1",
      "--mount",
      `type=bind,src=${g.entry},dst=/guest.mjs,readonly`,
      image,
      // Bound the guest even if the host collector disappears. The normal
      // host deadline starts first and is responsible for recording timeouts.
      "timeout", "-s", "KILL", Math.ceil(timeoutMs / 1000) + 1 + "s",
      "node", "--max-old-space-size=192",
      "/guest.mjs", ...(g.args ?? []),
    ];
  }
  if (process.platform !== "darwin") throw Error("Unsupported guest sandbox");
  const path = (s: string) => JSON.stringify(realpathSync(s));
  const profile = `(version 1)
    (deny default)
    (allow sysctl-read)
    ${g.localSockets ? `(allow signal (target same-sandbox))
    (allow network* (local unix-socket (subpath ${path(g.home)})) (remote unix-socket (subpath ${path(g.home)})))` : ""}
    (allow mach-lookup (global-name "com.apple.system.logger") (global-name "com.apple.system.notification_center"))
    (allow file-read-metadata)
    (allow file-read* file-map-executable (literal "/") (subpath "/System") (subpath "/usr/lib") (subpath "/usr/share")
      (literal "/dev/null") (literal "/dev/urandom") (literal "/dev/random") (literal "/private/etc/localtime")
      (literal ${path(process.execPath)}) (subpath ${path(g.cwd)}) (subpath ${path(g.home)})
      ${[...(g.read ?? []), ...(g.helpers ?? [])].map((p) => "(subpath " + path(p) + ")").join(" ")})
    (allow file-write* (subpath ${path(g.home)}) (literal "/dev/null"))
    (allow process-exec (literal ${path(process.execPath)}) ${(g.helpers ?? []).map((p) => "(literal " + path(p) + ")").join(" ")})
    ${g.helpers?.length ? "(allow process-fork)" : ""}
    ${g.port ? `(allow network-outbound (remote tcp "localhost:${g.port}"))` : ""}`;
  return [
    "/usr/bin/sandbox-exec",
    "-p",
    profile,
    process.execPath,
    "--max-old-space-size=384",
    g.entry,
    ...(g.args ?? []),
  ];
}

// Only the group leader owns the collector IPC pipe. The guest receives
// stdio, never the lease. Even SIGKILL of the collector closes the pipe.
// Keep this self-contained so the portable executable needs no helper file.
const supervisor = `
  const { spawn } = require("node:child_process");
  function stop() { process.kill(-process.pid, "SIGKILL"); }
  process.on("disconnect", stop);
  if (!process.connected) stop();
  const [, ms, command, ...args] = process.argv;
  setTimeout(stop, Number(ms));
  const job = spawn(command, args, { stdio: "inherit" });
  job.on("error", () => process.exit(126));
  job.on("exit", code => process.exit(code ?? 1));
`;

export async function execute(
  g: Guest,
  timeoutMs: number,
  signal: AbortSignal,
  raw: string,
  image = sandboxIdentity(),
) {
  const container = "agent-lab-" + randomUUID();
  const [bin, ...args] = command(g, container, image, timeoutMs);
  const env =
    process.platform === "linux"
      ? process.env
      : {
          NODE_ENV: "production" as const,
          HOME: g.home,
          TMPDIR: g.home,
          PATH: join(g.home, "bin"),
          LANG: "en_US.UTF-8",
        };
  signal.throwIfAborted();
  const launch = { cwd: g.cwd, env, detached: true };
  const child = process.platform === "darwin"
    ? spawn(process.execPath, [
        "--input-type=commonjs", "-e", supervisor, "--", String(timeoutMs), bin, ...args,
      ], { ...launch, stdio: ["pipe", "pipe", "pipe", "ipc"] })
    : spawn(bin, args, { ...launch, stdio: "pipe" });
  if (!child.stdout || !child.stderr || !child.stdin) throw Error("Missing guest pipes.");
  let length = 0,
    failure = "",
    done = false;
  function stop(reason: string) {
    if (done) return;
    failure ||= reason;
    if (child.pid)
      try {
        process.kill(-child.pid, "SIGKILL");
      } catch {}
    if (process.platform === "linux") {
      try {
        execFileSync("docker", ["rm", "-f", container], {
          stdio: "ignore",
          timeout: 5000,
        });
      } catch {}
    }
  }
  const cancel = () => stop("interrupted");
  signal.addEventListener("abort", cancel, { once: true });
  const timer = setTimeout(() => stop("timeout"), timeoutMs);
  const out: Buffer[] = [],
    err: Buffer[] = [];
  for (const [stream, parts] of [
    [child.stdout, out],
    [child.stderr, err],
  ] as const) {
    stream.on("data", (chunk: Buffer) => {
      length += chunk.length;
      if (length <= 32 * 1024 * 1024) parts.push(chunk);
      else if (!failure) stop("Output exceeded 32 MiB");
    });
  }
  child.stdin.on("error", () => {});
  child.stdin.end(g.stdin);
  try {
    const code = await new Promise<number | null>((resolve, reject) => {
      child.once("error", reject);
      child.once("close", resolve);
    });
    const stdout = Buffer.concat(out);
    writeFileSync(join(raw, "events.jsonl"), stdout, {
      mode: 0o600,
      flag: "wx",
    });
    writeFileSync(join(raw, "stderr"), Buffer.concat(err), {
      mode: 0o600,
      flag: "wx",
    });
    if (failure) throw Error(failure);
    if (!isUtf8(stdout)) throw Error("Guest stdout must be valid UTF-8.");
    if (code !== 0)
      throw Error(
        "Guest failed (" +
          code +
          ")." +
          (Buffer.concat(err).toString().trim()
            ? " Inspect private stderr."
            : " No diagnostics on stderr."),
      );
    return stdout.toString("utf8");
  } finally {
    // Reap helper descendants even if the group leader exited successfully.
    if (child.pid && process.platform === "darwin")
      try {
        process.kill(-child.pid, "SIGKILL");
      } catch {}
    done = true;
    clearTimeout(timer);
    signal.removeEventListener("abort", cancel);
  }
}
