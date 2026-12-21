import { benchmark } from "./lib/ticket-benchmark";

void benchmark(process.argv.slice(2)).then(code => {
  process.exitCode = code;
}).catch(error => {
  console.error(error instanceof Error ? error.message : "Ticket benchmark failed.");
  process.exitCode = 2;
});
