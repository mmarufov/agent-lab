import { readFileSync, writeFileSync, realpathSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join, resolve } from "node:path";
import { ok, deepStrictEqual as equal } from "node:assert/strict";
import {
  context,
  digest,
  get,
  listen,
  model,
  sha,
  transcript,
} from "./recorder.mjs";
import { session } from "./session.mjs";
import { launch } from "./service.mjs";

function paths(root, { modules, python, port }) {
  ok(
    Number.isInteger(port) && port >= 1024 && port <= 65535,
    "Choose a dedicated local Ollama port",
  );
  return {
    modules: realpathSync(resolve(root, modules)),
    python: resolve(root, python),
    origin: "http://127.0.0.1:" + port,
  };
}
export async function doctor(root, settings) {
  equal(
    process.platform,
    "darwin",
    "This adapter needs the macOS guest sandbox",
  );
  const { modules, python, origin } = paths(root, settings);
  const pkg = JSON.parse(readFileSync(join(modules, "openclaw/package.json")));
  equal(pkg.version, "2026.12.16");
  const cal = execFileSync(
    python,
    [
      "-IBc",
      "from importlib.metadata import version; print(version('radicale'), version('icalendar'))",
    ],
    { encoding: "utf8" },
  ).trim();
  ok(cal.startsWith("3.9.3 "));
  const version = await get(origin, "/api/version");
  const tags = await get(origin, "/api/tags");
  ok(
    tags.models.some((t) => t.name === model && t.digest === digest),
    "Check local model digest",
  );
  const runtime = [
    "tools.mjs",
    "session.mjs",
    "recorder.mjs",
    "calendar.py",
    "service.mjs",
    "prefetch.mjs",
  ].map((path) => sha(readFileSync(new URL(path, import.meta.url))));
  return JSON.stringify({
    version,
    model,
    digest,
    context,
    cal,
    openclaw: pkg.version,
    entry: sha(readFileSync(join(modules, "openclaw/openclaw.mjs"))),
    runtime,
  });
}

export async function invoke({
  root,
  settings,
  code,
  raw,
  cwd,
  home,
  source,
  seed,
  trial,
  task,
  timeoutMs,
  signal,
  execute,
}) {
  const { modules, python, origin } = paths(root, settings);
  const [request, ...events] = source
    .trimEnd()
    .split("\n")
    .map((s) => s.slice(6));
  const { timezone } = JSON.parse(request);
  const save = (name, value) =>
    writeFileSync(join(raw, name + ".json"), JSON.stringify(value), {
      mode: 0o600,
    });
  const service = await launch(
    python,
    raw,
    signal,
    events.map((s) => JSON.parse(s)),
  );
  let rec;
  try {
    const before = service.before;
    ok(before.ok);
    save("before", before);
    rec = await listen({
      origin,
      service,
      task,
      request,
      seed: sha(JSON.stringify([seed, trial, source])),
      signal,
      save,
      cwd,
      modules,
    });
    const g = session({
      modules,
      code,
      home,
      cwd,
      origin: rec.origin,
      auth: rec.auth,
      message: task + "\n\n" + request,
      timezone,
      timeoutMs,
    });
    let result, after;
    try {
      result = await execute(g);
    } finally {
      after = await service.request({ op: "snapshot" });
      save("after", after);
      rec.check();
    }
    ok(after.ok);
    const ps = await get(origin, "/api/ps");
    save("model", ps);
    ok(
      ps.models.some(
        (m) => m.digest === digest && m.context_length === context,
      ),
      "Active model or context changed",
    );
    const guest = JSON.parse(result);
    const trace = transcript(rec.calls, rec.rpcs, guest, request);
    const changes = after.moves
      .filter((m) => m.ok)
      .map(({ id, start, end }) => JSON.stringify({ id, start, end }));
    return {
      ...trace,
      outcome: {
        before: JSON.stringify(before.events),
        after: JSON.stringify(after.events),
        changes,
      },
    };
  } finally {
    rec?.close();
    await service.close();
  }
}
