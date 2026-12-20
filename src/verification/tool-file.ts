import { readFile } from "node:fs/promises";
import { relative, resolve } from "node:path";

// Read a snapshot without importing or executing the mapper on the host.
// Keep the authored bytes for review and the exact CommonJS sent to the guest.
export async function readTicketTool(file: string) {
  const toolPath = relative(process.cwd(), resolve(file));
  if (/[\p{Cc}\p{Bidi_Control}]/u.test(toolPath)) throw new Error("Invalid ticket tool path.");
  const originalSource = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(await readFile(file));
  if (!toolPath.endsWith(".ts")) return { source: originalSource, toolPath };
  const ts = await import("typescript");
  const output = ts.transpileModule(originalSource, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    reportDiagnostics: true,
  });
  if (output.diagnostics?.some(d => d.category === ts.DiagnosticCategory.Error))
    throw new Error("TypeScript tool has syntax errors.");
  return { source: output.outputText, toolPath, originalSource };
}
