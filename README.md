# Agent Lab

Did the agent create exactly one ticket? Drop its first confirmation *after* the database commits, let it retry, and inspect the actual rows. Agent Lab ties the answer to the fault, the tool source, and an independently verified repair.

![A verified repair beside the failed baseline](docs/screenshots/comparison-desktop.png)

The ticket workbench uses a real AI SDK tool loop, a deterministic model fixture, Workflow Local World, disposable Docker guests, and PostgreSQL. Optional repair generation runs libfx against local Ollama. The original Daily/Eve investigation workbench remains at `/runs`.

## Reproduce the failure and replay the repair

Requires Docker and pnpm **12.9.1**. pnpm installs Node 24 as specified by the project. The database uses loopback port **55437** and the workbench uses **3417**. From the repository root:

```sh
pnpm install --frozen-lockfile
cp -n .env.example .env.local
docker pull node@sha256:a5f4366e834695d5f363b920c104953a535d3a9864d1bdf74566a0ebe01daee5
pnpm db:up
pnpm dev:lab
```

Open [the verification workbench](http://127.0.0.1:3417/verification) and run **Lost ticket confirmation**, or use another terminal:

```sh
pnpm lab verify scenarios/tickets/lost-confirmation.json
# Prints the baseline run ID and exits 1 because two tickets exist.
pnpm lab replay <baseline-id> examples/support-ticket/recorded-candidate.cjs
pnpm lab compare <baseline-id> <candidate-run-id>
```

The replay file is the exact output from a recorded libfx run. Importing it labels its origin in the UI and executes it against fresh rows. The CLI, dashboard and TypeScript client use the same local API and verifier. Only generating a new proposal needs a model.

## Generate a fresh proposal

Start Ollama on loopback with `qwen3:latest` available. Run `ollama serve` if the service is stopped. `ollama pull qwen3` downloads the model if needed. In the repair workspace choose **Generate fx repair**, inspect its diff, then replay the candidate. The CLI equivalent:

```sh
pnpm lab repair <failed-baseline-id> --json
pnpm lab verify --candidate <proposal-id>
pnpm benchmark:tickets <proposal-id> 20
```

Generation can return invalid code, a candidate that still fails, or a passing change. Every submitted trial and generation attempt has its own record. No automatic promotion to the original source occurs.

## Bring a tool

The supported adapter runs a TypeScript or CommonJS ticket request mapper within the bundled support-ticket agent. It receives the subject, stable operation ID, and attempt number. The host accepts a subject and optional idempotency key. Export a single function with no external dependencies. [TypeScript tool](examples/support-ticket/tool.ts) · [Runnable integration](examples/support-ticket/verify.ts)

```ts
import { registerTicketAgent } from "./src/verification/client";
import { defaultScenario } from "./src/verification/types";

const agent = registerTicketAgent({ toolFile: "examples/support-ticket/tool.ts" });
const run = await agent.verify(defaultScenario("lost-confirmation"));
console.log(run.status, run.tickets);
```

The [scenario files](scenarios/tickets) cover lost confirmation, rate limiting, timeout, persistent failure, duplicate execution, malformed response, and a healthy control. The scenario builder exports the same versioned JSON accepted by the CLI. Supply `--json` for machine-readable output. `verify` and `replay` exit 0 for pass, 1 for a failed assertion, and 2 for invalid input, infrastructure error or cancellation.

## Evidence and operation

- [Results and raw evidence](docs/verification/results.md) cover paired trials, local repair attempts, held-out cases, timings and verification limits.
- [Architecture and research](docs/verification/design.md) cover state ownership, runtime boundaries, idempotency, prior art and integration decisions.
- [Local deployment and recovery](docs/verification/operations.md) covers production build, exact environment settings, cancellation, tests and cleanup.
- The [45-second walkthrough](docs/verification/launch.md) follows the failed run and the verified repair.

The Daily/Eve investigator can still diagnose saved outage captures with scoped evidence tools, evaluate citations and review findings. Use `pnpm daily:up` and `pnpm daily:capture` for that separate application lab. Live Daily investigations use Eve and AI Gateway credentials. Viewing existing investigations and running the ticket regression require no Gateway credentials.
