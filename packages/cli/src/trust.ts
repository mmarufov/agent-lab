import { readFileSync } from "node:fs";
import type { HostKind } from "../../runner/src/host";
import { adapter, grader } from "./setup";
import { frameworkAdapter } from "./framework-template";
import { ollamaAdapter } from "./ollama-template";
import { embedded } from "./assets";

function asset(key: string) {
  return embedded?.[key] ?? readFileSync(new URL("../../../examples/" + key, import.meta.url), "utf8");
}

// Accept only a byte-for-byte reconstruction. No template fragment from the
// checkout is evaluated. JSON vocabulary and tool names remain string data.
function generatedGrader(code: string) {
  function value(name: string) {
    const prefix = "const " + name + " = ";
    const line = code.split("\n").find(line => line.startsWith(prefix));
    if (!line) return;
    const data: unknown = JSON.parse(line.slice(prefix.length, -1));
    if (data === null && name === "vocabulary") return;
    if (!Array.isArray(data) || !data.every(x => typeof x === "string"))
      throw Error("Invalid vocabulary");
    return data as string[];
  }
  try {
    return code === grader(value("vocabulary"), value("requiredTools"));
  } catch {
    return false;
  }
}

export function classifyHost(source: string | undefined, checker: string): HostKind {
  if (source === undefined && checker === asset("process/grade.mjs")) return "offline";
  if (source === asset("effects/adapter.mjs") && checker === asset("effects/grade.mjs")) return "offline";
  if (generatedGrader(checker)) {
    if (source === adapter) return "offline";
    if (source === ollamaAdapter || source === frameworkAdapter) return "loopback";
  }
  return "custom";
}
