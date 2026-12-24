# Ticket verification workbench

Did the agent create exactly one ticket? Drop its first confirmation *after* the database commits, let it retry, and inspect the actual rows. Agent Lab ties the answer to the fault, the tool source, and an independently verified repair.

![A verified repair beside the failed baseline](../screenshots/comparison-desktop.png)

The ticket workbench uses a real AI SDK tool loop, a deterministic model fixture, Workflow Local World, disposable Docker guests, and PostgreSQL. Optional repair generation runs libfx against local Ollama. The original Daily/Eve investigation workbench remains at `/runs`.

## Reproduce the failure and replay the repair

Requires Docker and pnpm **12.10.1**. pnpm installs Node 24 as specified by the project. The database uses loopback port **55437** and the workbench uses **3417**. From the repository root:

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

You can also make the command family explicit with `pnpm lab tickets compare <baseline-id> <candidate-run-id>` or `pnpm lab db evaluate latest`. These commands run from the repository. Put `--json` before or after the IDs. The installed CLI handles local experiments only.

After admission, each ticket trial gets three minutes for polling, including responses and waits. A result arriving exactly at expiry is too late. Timing out stops the local wait. Use the saved trial ID to check `/verification/<id>` before retrying.

The replay file is the exact output from a recorded libfx run. Importing it labels its origin in the UI and executes it against fresh rows. The CLI, dashboard and TypeScript client use the same local API and verifier. Only generating a new proposal needs a model.

## Generate a fresh proposal

Start Ollama on loopback with `qwen3:latest` available. Run `ollama serve` if the service is stopped. `ollama pull qwen3` downloads the model if needed. In the repair workspace choose **Generate fx repair**, inspect its diff, then replay the candidate. The CLI equivalent:

```sh
pnpm lab repair <failed-baseline-id> --json
pnpm lab verify --candidate <proposal-id>
pnpm benchmark:tickets <proposal-id> 20
```

The benchmark accepts a proposal UUID and 1–100 pairs (default 20). It checks the source of the requested proposal, the matched baseline, ticket events, assertions and mapper contract, then requires consistent settings across pairs. Exit 0 means every baseline failed and its candidate passed. Exit 1 means the measured improvement did not hold for every pair. Exit 2 signals invalid input, infrastructure trouble or inconsistent evidence. Only complete runs support a benchmark claim.

Generation can return invalid code, a candidate that still fails, or a passing change. Every submitted trial and generation attempt has its own record. No automatic promotion to the original source occurs.

## Bring a tool

The supported adapter runs a TypeScript or CommonJS ticket request mapper within the bundled support-ticket agent. It receives the subject, stable operation ID, and attempt number. The host accepts a subject and optional idempotency key. Export a single function with no external dependencies. [TypeScript tool](../../examples/support-ticket/tool.ts) · [Runnable integration](../../examples/support-ticket/verify.ts)

```ts
import { registerTicketAgent } from "./src/verification/client";
import { defaultScenario } from "./src/verification/types";

const agent = registerTicketAgent({ toolFile: "examples/support-ticket/tool.ts" });
const run = await agent.verify(defaultScenario("lost-confirmation"));
console.log(run.status, run.tickets);
```

The [scenario files](../../scenarios/tickets) cover lost confirmation, rate limiting, timeout, persistent failure, duplicate execution, malformed response, and a healthy control. The scenario builder exports the same versioned JSON accepted by the CLI. Supply `--json` for machine-readable output. `verify` and `replay` exit 0 for pass, 1 for a failed assertion, and 2 for invalid input, infrastructure error or cancellation.

## Evidence and operation

- [Results and raw evidence](results.md) cover paired trials, local repair attempts, held-out cases, timings and verification limits.
- [Architecture and research](design.md) cover state ownership, runtime boundaries, idempotency, prior art and integration decisions.
- [Local deployment and recovery](operations.md) covers production build, exact environment settings, cancellation, tests and cleanup.
- The [45-second walkthrough](launch.md) follows the failed run and the verified repair.

The Daily/Eve investigator can still diagnose saved outage captures with scoped evidence tools, evaluate citations and review findings. Use `pnpm daily:up` and `pnpm daily:capture` for that separate application lab. Live Daily investigations use Eve and AI Gateway credentials. Viewing existing investigations and running the ticket regression require no Gateway credentials.
