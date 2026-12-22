# Verifying an external effect

The ticket workbench helps you decide whether a tool change makes one logical request safe to retry. A ticket ID returned to the agent shows that a ticket exists, but only the ticket service knows how many rows were created.

```mermaid
flowchart LR
  CLI["CLI or TypeScript client"] --> API["Local Next.js API"]
  UI["Run detail and comparison"] --> API
  API --> W["Workflow Local World"]
  W --> A["AI SDK ticket agent"]
  A --> G["Disposable Docker request mapper"]
  G -->|validated request| S["Trusted ticket service"]
  S --> DB[("PostgreSQL tickets and events")]
  S -->|fault or receipt| A
  W --> V["Independent verifier"]
  DB -->|read-only snapshot| V
  V --> DB
  DB --> API
  API --> F["libfx + local Ollama"]
  F -->|bounded candidate source| API
  API -->|fresh replay| W
```

## One ambiguous write

1. The caller requests a ticket for an authenticated customer. The controller supplies a stable operation identity and an attempt number, and each request mapper runs in its own container.
2. The service commits the ticket and its trace record atomically, then the loss injector returns a failed delivery to the tool.
3. The agent sees the missing acknowledgment and retries within its configured budget. Its final response uses the ID it actually received. The deterministic model sees the last receipt and the retry budget but has no database access.
4. The verifier opens a separate read-only SQL transaction and checks the rows, their association with trusted service events, fault delivery, retry count and the final claim. A completed execution can still fail verification, and incomplete evidence is inconclusive.
5. When a developer requests a repair, libfx sees the failing evidence, the mapper source, the public service contract and any failed replay feedback. A replay binds the candidate to the baseline's scenario, model and assertion digests, and each run gets fresh tickets and events.

The Daily/Eve investigator under `/runs` is still a separate workbench that uses captured evidence, its original evaluations and the original worker, while ticket verification runs on Workflow's local runtime. The SQL trial ID and Workflow run ID connect the two ticket-runtime stores, and reads and stream reconnects can't enqueue work.

## Design and research decisions

| Question | Evidence | Decision |
| --- | --- | --- |
| What already exists? | [EnterpriseSim](https://arxiv.org/abs/2612.01881) grades SQL state under ambiguity and contention. [τ-bench](https://arxiv.org/abs/2406.12045) grades final state. [LangSmith](https://docs.langchain.com/langsmith/evaluation) connects traces, datasets and evaluation. | Ship a small integration that takes a developer from their own tool source to an inspectable repair and repeatable regression. |
| Who owns ground truth? | [Vercel's agent eval examples](https://vercel.com/blog/agent-evals) include an external verifier. [Rauch's interview](https://content.delphi.co/guillermo/vercel-ceo-reveals-his-agentic-engineering-962158b64d56) and the [Ship keynote](https://vercel.com/blog/vercel-ship-2026-recap) discuss using evidence for verification and repair. | Keep authoritative side effects and verification outside both agent environments. |
| What identifies a retry? | [AWS](https://aws.amazon.com/builders-library/making-retries-safe-with-idempotent-APIs/) explains caller intent and atomic recording. [Workflow](https://workflow-sdk.dev/docs/foundations/idempotency) distinguishes run admission from effect deduplication. | Track run ID, logical operation, attempt and resulting ticket ID separately. SQL uniqueness and an atomic insert enforce deduplication. |
| Which integrations run locally? | [AI SDK testing](https://ai-sdk.dev/docs/ai-sdk-core/testing), [Workflow Local World](https://workflow-sdk.dev/worlds/local), [libfx providers](https://fx.sh/docs/lib/providers), [Next.js](https://nextjs.org/docs/app/getting-started/deploying) | Use the pinned AI SDK model fixture for regression, compiled Workflow steps for orchestration, and real local inference for generating proposals. Calling libfx directly gives the repair model a single bounded output. The [harness adapter](https://vercel.com/changelog/fx-harness-adapter-now-separates-host-and-sandbox) is relevant for a future repository-editing agent. |
| Which hosted features earn their cost? | [Sandbox quotas](https://vercel.com/docs/sandbox/pricing), [Drives](https://vercel.com/docs/drives), [Sandbox snapshots](https://vercel.com/docs/sandbox/concepts/snapshots), [AI Gateway](https://vercel.com/docs/ai-gateway) | Docker supplies the isolated guest, and SQL and immutable run identities are enough for this scenario. Hosted trials require a controlled project and a verified spending limit. Daily's existing live inference can use Gateway. |
| When would more tools help? | [screen-relay](https://github.com/vercel-labs/screen-relay), [agent-browser](https://github.com/vercel-labs/agent-browser), [Board](https://vercel.com/docs/board), [eve](https://eve.dev/docs) | A future browser agent could use a dedicated guest desktop, but Playwright covers the dashboard today. The current run has one orchestrator, and Eve already supports the original investigation use case. |

## Trust and operation

The server and database administrator are trusted, and deployment assumes a single user on a trusted machine, so bind to loopback. The local web API checks host, origin, execution configuration and JSON mutation requests. Source hashes bind ordinary runs to the code in this checkout, but they aren't remote attestation or protection from a database administrator. Source hashes and fingerprints also assume a trusted host running a build made from those sources, so rebuild after checkout changes.

The Docker guest receives the mapper and a small JSON input over stdin. It runs as an unprivileged user with a read-only root, dropped capabilities, PID/CPU/memory limits, a wall-clock deadline, limited output, and no network or host mounts. The controller validates the result and performs the scoped ticket write, and the guest never receives SQL credentials, a Docker socket, a checkout, assertion files or model credentials. The host needs Docker access, so treat the host and daemon as privileged infrastructure.

Repair generation is explicit and local. The model receives synthetic trial data, has no shell or editor tools, and returns source as data. A proposal and a verified candidate are different states. Keep suspicious or failed candidates as evidence. To adopt a successful change, review its diff and apply it deliberately in your own repository.

The missing confirmation is simulated at the service boundary, but the persisted rows, container runs, local model inference, workflow execution and SQL verification are real. This release targets one support-ticket adapter with a bounded request mapper. General repositories, arbitrary harnesses, hosted multi-tenancy, authorization for remote users, desktop streaming and model-comparison experiments are future work.

## Integration improvements to investigate

- Contribute a small AI SDK + Workflow example that joins a stable logical operation ID, an independent store and a lost-confirmation test. Its fixture shows how retrying an orchestration step differs from retrying a tool call with a fresh call ID.
- Offer a libfx example with a local OpenAI-compatible provider, bounded structured source output, provider-reported usage, a separate execution verdict, and examples of invalid output and a failed replay.
- Next, add an adapter with a materially different effect, such as an outbox notification, to learn which parts of the scenario format generalize before expanding harness support.

## Candidate contract and trace integrity

Before using a new build, apply migration 017 with `pnpm db:migrate`. It
preserves earlier rows, and historical runs stay inspectable, but a
historical candidate without a contract can't establish a verified repair.
Through migration 016, new trial admission also binds the service and guest
runtime, and a mismatch before guest execution closes the trial as
inconclusive. To repeat a historical comparison on a current runtime,
create a new baseline and use `pnpm lab replay` with the archived candidate.

The six assertions describe one scenario, and a healthy baseline can pass
them without demonstrating safe retries, so a candidate must also pass the
mapper contract. Each replay exercises two newly generated operation IDs
with identical subjects and a late retry of the first operation. The three
isolated mapper calls must preserve the subject, give the retry the same
nonempty key and give the second operation a different one. PostgreSQL
stores the requests, checks, executed source hash and checker digest on
that run. The probes check mapper output, while the scenario and service
integration tests check actual SQL effects. A failed contract blocks
approval even at 6/6, and missing or inconsistent contract evidence makes
the evaluation inconclusive.

Run IDs scope SQL uniqueness, and a separate operation ID stays stable
across attempts in a trial. The verifier walks the ordered model, retry,
tool, fault, commit or reuse, and recovery records, then checks the final
response event, using explicit data fields for identity and ordering. A
malformed trace can't be scored as a successful outcome. The workbench and
ticket comparison CLI also check the parent and the matched runtime, model,
assertion and scenario digests.

The TypeScript client, ticket CLI and standalone contract check share a
loader that transpiles UTF-8 TypeScript without importing the mapper. For a
custom tool, the client supplies its relative path and original source for
review, and the launch keeps that snapshot and the executed CommonJS.
`originalHash` identifies the supplied text and `sourceHash` the executed
text. A diff against transpiled TypeScript is for review only, so translate
the proposed behavior back into the authored file and rerun it.

With the local workbench running, try the same TypeScript example through
either entry point. The starter mapper is expected to duplicate a write
after a lost confirmation.

```sh
pnpm lab verify --tool examples/support-ticket/tool.ts --json
pnpm exec tsx examples/support-ticket/verify.ts
pnpm lab replay BASELINE_UUID examples/support-ticket/recorded-candidate.cjs --json
pnpm lab compare BASELINE_UUID CANDIDATE_UUID --json
pnpm exec tsx scripts/ticket-suite.ts examples/support-ticket/recorded-candidate.cjs
```

Replace the UUID placeholders with recorded IDs. Importing reviewed source
works for completed passing controls and failed baselines, but automatic
generation still requires a failed baseline. The suite creates a separate
proposal for each control and checks its matching parent.
