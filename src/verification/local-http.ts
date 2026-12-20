export function localHttp(baseUrl = process.env.LAB_BASE_URL ?? "http://127.0.0.1:3417") {
  const base = new URL(baseUrl);
  if (base.username || base.password || base.protocol !== "http:" || !["127.0.0.1", "localhost", "[::1]"].includes(base.hostname))
    throw new Error("LAB_BASE_URL must point to a local HTTP server.");

  return async function request<T>(path: string, body?: unknown, signal = AbortSignal.timeout(330_000)): Promise<T> {
    const url = new URL(path, base);
    if (url.origin !== base.origin) throw new Error("Verification requests must use the configured origin.");
    const response = await fetch(url, {
      method: body === undefined ? "GET" : "POST", signal, redirect: "error",
      headers: { "Content-Type": "application/json", Origin: base.origin },
      body: body === undefined ? undefined : JSON.stringify(body),
    }).catch(error => {
      if (signal.aborted) throw signal.reason;
      throw new Error("Cannot reach the local ticket workbench. Check LAB_BASE_URL and start pnpm dev:lab. Inspect any recorded trial ID before retrying.", { cause: error });
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error?.message ?? `HTTP ${response.status}`);
    return result;
  };
}
