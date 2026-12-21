import { stripVTControlCharacters } from "node:util";

export function plain(text: string) {
  return stripVTControlCharacters(text).replace(/[\p{Cc}\p{Bidi_Control}]/gu, c => c === "\n" ? c : " ");
}

// Repository-only commands have historical success payloads. All argument,
// admission and infrastructure errors use the installed CLI's error shape.
export async function repositoryCommand(argv: string[], run: (args: string[]) => Promise<void>) {
  try {
    await run(argv);
  } catch (error) {
    const message = plain(error instanceof Error ? error.message : "Command failed.");
    const index = argv.indexOf("--json"), end = argv.indexOf("--");
    if (index >= 0 && (end < 0 || index < end)) {
      const command = argv.find(arg => !["--json", "db", "tickets"].includes(arg)) ?? "help";
      console.log(JSON.stringify({
        version: 1, command, exitCode: 2, error: { message, hint: "See pnpm lab --help." },
      }));
    } else console.error(message);
    process.exitCode = 2;
  }
}
