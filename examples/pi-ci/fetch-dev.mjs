// Fetch public bytes on the trusted host only. Existing cached bytes are rechecked.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { hash } from "./prepare.mjs";
import pins from "./dev-sources.json" with { type: "json" };

const cache = process.argv[2];
if (!cache) throw Error("Usage: node fetch-dev.mjs PRIVATE_CACHE");
mkdirSync(cache, { recursive: true, mode: 0o700 });
const api = (path) =>
  execFileSync("gh", ["api", path], { timeout: 60000, maxBuffer: 1024 * 1024 });
for (const { id, url, rawHash } of pins) {
  const job = id === "mocha",
    name = job ? "mocha.log" : new URL(url).pathname.split("/").at(-1);
  const path = join(cache, name);
  const endpoint = "repos/mochajs/mocha/actions/jobs/148714166405";
  let data;
  if (existsSync(path)) data = readFileSync(path);
  else if (job) data = api(endpoint + "/logs");
  else {
    const res = await fetch(
      url
        .replace("github.com", "raw.githubusercontent.com")
        .replace("/blob/", "/"),
      { signal: AbortSignal.timeout(60000) },
    );
    if (!res.ok)
      throw Error("Could not fetch " + name + " (" + res.status + ")");
    data = Buffer.from(await res.arrayBuffer());
  }
  if (hash(data) !== rawHash) throw Error("Digest mismatch for " + name);
  if (!existsSync(path)) writeFileSync(path, data, { flag: "wx", mode: 0o600 });
  const meta = join(cache, "mocha.meta.json");
  if (job && !existsSync(meta)) {
    const j = JSON.parse(api(endpoint));
    if (j.conclusion !== "success" || j.html_url !== url)
      throw Error("Mocha status changed");
    const run = JSON.parse(api("repos/mochajs/mocha/actions/runs/" + j.run_id));
    writeFileSync(
      meta,
      JSON.stringify({
        url,
        job: j.name,
        status: j.conclusion,
        repo: "mochajs/mocha",
        sha: run.head_sha,
        created: run.created_at,
        steps: j.steps.map((s) => [s.name, s.conclusion]),
      }),
      { mode: 0o600, flag: "wx" },
    );
  }
  console.log("Verified", id);
}
