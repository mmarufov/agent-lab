import { writeFileSync, mkdirSync, copyFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
export const names = ["calendar_list", "calendar_move"];
export function session({
  modules,
  code,
  home,
  cwd,
  origin,
  auth,
  message,
  timezone,
  timeoutMs,
}) {
  const dir = join(home, "calendar");
  mkdirSync(dir);
  mkdirSync(join(home, "state"), { mode: 448 });
  const json = (path, data) => writeFileSync(path, JSON.stringify(data));
  json(join(dir, "package.json"), {
    name: "lab-calendar",
    version: "1.0.0",
    type: "module",
    openclaw: { extensions: ["./tools.mjs"] },
  });
  json(join(dir, "openclaw.plugin.json"), {
    id: "lab-calendar",
    name: "CalDAV",
    categories: ["other"],
    contracts: { tools: names },
    activation: { onStartup: true },
    configSchema: { type: "object", additionalProperties: false },
  });
  for (const name of ["tools.mjs", "prefetch.mjs"])
    copyFileSync(new URL(name, import.meta.url), join(dir, name));
  writeFileSync(join(dir, "policy.mjs"), code);
  writeFileSync(
    join(dir, "connection.mjs"),
    "export const endpoint=" +
      JSON.stringify(origin + "/calendar/" + auth) +
      ", timezone=" +
      JSON.stringify(timezone) +
      ";",
  );
  const config = join(home, "config.json");
  json(config, {
    models: {
      mode: "replace",
      providers: {
        localbench: {
          baseUrl: origin + "/v1",
          apiKey: auth,
          api: "openai-completions",
          models: [
            {
              id: "qwen3:latest",
              name: "Qwen3",
              contextWindow: 32768,
              maxTokens: 1024,
              reasoning: false,
              input: ["text"],
            },
          ],
        },
      },
    },
    agents: {
      defaults: {
        workspace: cwd,
        model: { primary: "localbench/qwen3:latest" },
        skipBootstrap: true,
        contextInjection: "never",
        userTimezone: timezone,
      },
    },
    tools: {
      codeMode: { enabled: false },
      toolSearch: { enabled: false },
      allow: ["lab-calendar", ...names],
    },
    skills: { allowBundled: [] },
    plugins: {
      allow: ["lab-calendar"],
      load: { paths: [dir] },
      entries: { "lab-calendar": { enabled: true } },
      slots: { memory: "none" },
    },
  });
  const cli = realpathSync(join(modules, "openclaw/openclaw.mjs"));
  const entry = join(home, "run.mjs");
  writeFileSync(
    entry,
    `process.env.TMPDIR=".";process.env.OPENCLAW_CONFIG_PATH=process.env.HOME+"/config.json";process.env.OPENCLAW_STATE_DIR=process.env.HOME+"/state";process.chdir(process.env.HOME);process.env.OPENCLAW_NO_RESPAWN="1";process.env.OPENCLAW_DISABLE_BONJOUR="1";process.env.OPENCLAW_DISABLE_MDNS="1";process.env.OPENCLAW_DISABLE_LAZY_RUNTIME_INSTALL="1";process.env.NODE_COMPILE_CACHE=process.env.HOME+"/cache";await import("./calendar/prefetch.mjs");process.argv[1]=${JSON.stringify(cli)};await import(process.argv[1]);`,
  );
  return {
    cwd,
    home,
    entry,
    localSockets: true,
    helpers: [process.execPath],
    read: [modules],
    port: Number(new URL(origin).port),
    args: [
      "agent",
      "--local",
      "--session-id",
      "bench",
      "--json",
      "--thinking",
      "off",
      "--timeout",
      String(Math.floor(timeoutMs / 1000)),
      "--message",
      message,
    ],
  };
}
