import { parseArgs } from "node:util";
import { investigationHelp, ticketHelp } from "../packages/cli/src/help";
import { cli } from "../packages/cli/src/index";
import { repositoryCommand } from "../packages/lab/src/repository-command";

async function dispatch(argv: string[]) {
  const args = [...argv];
  const leading = args[0] === "--json";
  if (leading) args.shift();
  const namespace = ["tickets", "db"].includes(args[0]) ? args.shift() : undefined;
  if (namespace && args[0] === "--json") args.splice(0, 2, args[1] ?? "help", "--json");
  if (leading) args.splice(1, 0, "--json");
  const [command, ...rest] = args;
  const group = namespace === "tickets" ? ticketHelp : namespace === "db" ? investigationHelp : undefined;
  if (group && command && !["--help", "-h", "help"].includes(command) && !Object.hasOwn(group, command))
    throw Error("Unknown " + namespace + " command. See pnpm lab --help.");
  if (!command || ["--help", "-h", "help", "--version", "-v"].includes(command))
    return cli(args, true);

  // Dispatch by operands, never by a raw argv index. The destination parser
  // validates its full grammar against the original flags and their values.
  const { values, positionals, tokens } = parseArgs({
    args: rest, allowPositionals: true, strict: false, tokens: true,
    options: {
      json: { type: "boolean" }, help: { type: "boolean", short: "h" },
      version: { type: "boolean", short: "v" },
    },
  });
  if (values.help || values.version) return cli(args, true);
  const specific = tokens.some(t => t.kind === "option" && t.name !== "json");
  const [target] = positionals;
  const local = !namespace && (
    (command === "review" && (specific || /^v[1-9]\d*$/.test(target))) ||
    (command === "init" && (specific || target !== undefined)) ||
    (command === "run" && (specific || target === undefined)) ||
    (["inspect", "compare"].includes(command) && (specific || positionals.some(id => id.startsWith("exp-"))))
  );
  if (!local && Object.hasOwn(ticketHelp, command)) {
    const { ticketCommand } = await import("./lab-tickets");
    return ticketCommand(args);
  }
  if (!local && Object.hasOwn(investigationHelp, command)) {
    const { databaseCommand } = await import("../packages/lab/src/cli");
    return databaseCommand(args);
  }
  return cli(args, true);
}

void repositoryCommand(process.argv.slice(2), dispatch);
