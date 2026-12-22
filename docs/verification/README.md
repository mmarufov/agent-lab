# Ticket verification workbench

The ticket workbench tests whether an agent that retries still creates exactly one ticket. It drops the agent's first confirmation after the database commits, lets the agent retry, inspects the actual rows, and ties the result to the fault, the tool source and an independently verified repair.

![A verified repair beside the failed baseline](../screenshots/comparison-desktop.png)

The workbench uses a real AI SDK tool loop, a deterministic model fixture, Workflow Local World, disposable Docker guests and PostgreSQL. Generating a repair is optional and runs libfx against a local Ollama model.

## Reproduce the failure and replay the repair

You need Docker and pnpm 12.10.1, and pnpm installs Node 24 as the project specifies. The database listens on loopback port 55437 and the workbench on 3417. From the repository root:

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

These commands run from the repository, because the installed CLI only handles local experiments. You can name the command family explicitly, as in `pnpm lab tickets compare <baseline-id> <candidate-run-id>` or `pnpm lab db evaluate latest`, and add `--json` before or after the IDs for machine-readable output.

After a ticket trial is admitted, the CLI waits up to three minutes for its result. A timeout only stops the local wait, so check `/verification/<id>` with the saved trial ID before you retry.

The replay file is the exact output of a recorded libfx run. Importing it labels its origin in the UI and runs it against fresh rows. The CLI, dashboard and TypeScript client share one local API and verifier, and only generating a new proposal needs a model.

## Generate a fresh proposal

Start Ollama on loopback with `qwen3:latest` available (`ollama serve` starts the service and `ollama pull qwen3` downloads the model). In the repair workspace, choose **Generate fx repair**, inspect the diff, then replay the candidate. From the CLI:

```sh
pnpm lab repair <failed-baseline-id> --json
pnpm lab verify --candidate <proposal-id>
pnpm benchmark:tickets <proposal-id> 20
```

The benchmark takes a proposal UUID and 1 to 100 pairs (default 20). It checks the requested proposal's source, the matched baseline, ticket events, assertions and the mapper contract, and every pair must use the same settings. It exits 0 if every baseline failed and its candidate passed, 1 if the improvement didn't hold for every pair, and 2 for invalid input, infrastructure trouble or inconsistent evidence. Only a complete run supports a benchmark claim.

Generation can return invalid code, a candidate that still fails, or a passing change. Every trial and generation attempt gets its own record, and nothing is promoted to the original source automatically.

## Bring a tool

The supported adapter runs your TypeScript or CommonJS ticket request mapper inside the bundled support-ticket agent. The mapper receives the subject, a stable operation ID and the attempt number, and returns only a subject and an optional idempotency key. Export a single function with no external dependencies. See the [TypeScript tool](../../examples/support-ticket/tool.ts) and the [runnable integration](../../examples/support-ticket/verify.ts).

```ts
import { registerTicketAgent } from "./src/verification/client";
import { defaultScenario } from "./src/verification/types";

const agent = registerTicketAgent({ toolFile: "examples/support-ticket/tool.ts" });
const run = await agent.verify(defaultScenario("lost-confirmation"));
console.log(run.status, run.tickets);
```

The [scenario files](../../scenarios/tickets) cover lost confirmation, rate limiting, timeout, persistent failure, duplicate execution, malformed response and a healthy control. The scenario builder exports the same versioned JSON that the CLI accepts. `verify` and `replay` exit 0 on a pass, 1 on a failed assertion, and 2 on invalid input, an infrastructure error or cancellation.

## Evidence and operation

- [Results and raw evidence](results.md): paired trials, local repair attempts, held-out cases, timings and verification limits.
- [Architecture and research](design.md): state ownership, runtime boundaries, idempotency, prior art and integration decisions.
- [Local deployment and recovery](operations.md): the production build, exact environment settings, cancellation, tests and cleanup.
- The [45-second walkthrough](launch.md) follows the failed run and the verified repair.

The original Daily/Eve investigation workbench is still at `/runs`. It diagnoses saved outage captures with scoped evidence tools, evaluates citations and reviews findings. Use `pnpm daily:up` and `pnpm daily:capture` for the separate Daily application lab. Live Daily investigations use Eve and AI Gateway credentials, but viewing existing investigations and running the ticket regression don't need Gateway credentials.
