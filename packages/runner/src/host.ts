import { AsyncLocalStorage } from "node:async_hooks";
import { workloadReader } from "./inputs";
import { realpathSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import type { Config } from "../../contracts/src/experiment";
import { createHash } from "node:crypto";
import { hash } from "./trace";

export type HostKind = "offline" | "loopback" | "custom";
type Scope = {
  classify: (adapter: string | undefined, verifier: string) => HostKind;
  localModel: boolean;
  dispose: Set<() => void>;
};

// Each CLI invocation has a separate lifetime. Direct imports of the low-level
// runner are for trusted application code; they do not install CLI policy.
export const hostScope = new AsyncLocalStorage<Scope>();

export async function withHostPolicy<T>(
  classify: Scope["classify"], localModel: boolean, action: () => Promise<T>,
) {
  const scope: Scope = { classify, localModel, dispose: new Set() };
  return hostScope.run(scope, async () => {
    try {
      return await action();
    } finally {
      for (const close of scope.dispose) close();
    }
  });
}

// Approval is intentionally outside the checkout. Bind it to this checkout,
// settings, workload declaration and executable files, never to a filename alone.
export function hostPlan(file: string, raw: string, config: Config, adapter: string | undefined, verifier: string, cwd = process.cwd(), read = workloadReader(file)) {
  const scope = hostScope.getStore();
  const root = dirname(resolve(file));
  const pin = (path: string, content?: string) => {
    const data = content ?? read(path);
    const location = realpathSync(resolve(root, path));
    const stat = statSync(location);
    if (!stat.isFile() || stat.size > 16 * 1024 * 1024)
      throw Error("Expected a regular host file up to 16 MiB.");
    return { path, location, sha256: createHash("sha256").update(data).digest("hex") };
  };
  const files = [
    ...(config.adapter ? [pin(config.adapter, adapter)] : []),
    pin(config.verifier, verifier),
    ...(config.hostFiles ?? []).map(path => pin(path)),
  ];
  const digest = hash({ version: 1, file: realpathSync(file), cwd: realpathSync(cwd), config: hash(raw), files });
  const kind = scope?.classify(adapter, verifier) ?? "custom";
  return {
    kind, digest, files: files.map(({ path, sha256 }) => ({ path, sha256 })),
    authorized: kind === "offline" || (kind === "loopback" && !!scope?.localModel)
      || process.env.AGENT_LAB_TRUST_DIGEST === digest,
    destination: kind === "loopback" ? "127.0.0.1:" + (Number.isSafeInteger(config.settings?.port) ? String(config.settings?.port) : "unset")
      : kind === "offline" ? "offline" : "host code, unrestricted by the guest sandbox",
  };
}
