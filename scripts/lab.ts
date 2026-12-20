import { investigationHelp, ticketHelp } from "../packages/cli/src/help";
import { cli } from "../packages/cli/src/index";

async function dispatch() {
  const args = process.argv.slice(2);
  const [command, target] = args;
  const offline = args.some(arg => ["--help", "-h", "--version", "-v"].includes(arg));
  const experiment = !offline && (
    (command === "review" && (/^v[1-9]\d*$/.test(target) || target?.startsWith("--"))) ||
    (command === "init" && target !== undefined && target !== "--json") ||
    (command === "run" && (!target || target.startsWith("-"))) ||
    (["inspect", "compare"].includes(command) && target?.startsWith("exp-"))
  );
  if (!offline && !experiment) {
    if (Object.hasOwn(ticketHelp, command)) return import("./lab-tickets");
    if (Object.hasOwn(investigationHelp, command)) {
      const usage = investigationHelp[command];
      const count = usage.includes(" ") ? 2 : 1;
      if (args.filter(arg => arg !== "--json").length !== count ||
          args.slice(1).some((arg, i) => arg.startsWith("-") && !(i + 1 === count && arg === "--json"))) {
        throw new Error("Usage: pnpm lab " + usage + " [--json]");
      }
      return import("../packages/lab/src/cli");
    }
  }
  await cli(args, true);
}

void dispatch().catch(error => {
  const message = error instanceof Error ? error.message : "Command failed.";
  if (process.argv.includes("--json")) console.log(JSON.stringify({ version: 1, error: message }));
  else console.error(message);
  process.exitCode = 2;
});
