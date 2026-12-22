# Running the ticket workbench

Serve the workbench from a production build on loopback, then inspect, cancel or recover its trials and run the test suites.

## Local deployment

Build and serve from the full checkout, because the CLI, server and worker expect the repository root as their working directory. Keep the editable fixture and the model and verifier source next to the build, since run identity includes source digests. First [install the dependencies, pull the guest image and start the database](README.md#reproduce-the-failure-and-replay-the-repair), then run:

```sh
pnpm db:migrate
pnpm build
LAB_LOCAL_EXECUTION=1 WORKFLOW_TARGET_WORLD=local \
  WORKFLOW_LOCAL_BASE_URL=http://127.0.0.1:3417 \
  pnpm exec next start --hostname 127.0.0.1 --port 3417
```

Stop the development server first, since the production build uses the same port. Ticket workflows run in the Next.js process. To run legacy investigations too, start `pnpm lab:worker` separately in the checkout with the same `.env.local`. In development, `pnpm dev:lab` migrates the database and starts both.

| Setting | Purpose |
| --- | --- |
| `DATABASE_URL` | Local PostgreSQL connection from `.env.local`. The dedicated Compose volume belongs to project `agent-lab-verification`. |
| `LAB_BASE_URL` | Loopback origin for the CLI, browser tests and workbench startup. The example's default is `http://127.0.0.1:3417`. |
| `LAB_LOCAL_EXECUTION` | `1` enables local mutations in a production build. `0` gives a read-only web viewer. |
| `WORKFLOW_TARGET_WORLD`, `WORKFLOW_LOCAL_BASE_URL` | Set these for the ticket Next.js process only. The development launcher sets them, and legacy Eve tests run their own local worlds on ephemeral ports. |
| `WORKFLOW_LOCAL_DATA_DIR` | Optional override for the ticket server. Defaults to this checkout's ignored `.workflow-data/`. Keep it across restarts. |
| Ollama | Optional generation service at `127.0.0.1:11434`. The repair harness explicitly selects this local endpoint, and there's no paid fallback. |

## Inspect, cancel and retain evidence

Open a run by its SQL ID at `/verification/<id>`. Live details come from saved events and an SSE connection; to reconnect, close and reopen the page. The CLI uses the same local HTTP API and works headlessly in CI, and you can call the API directly:

```sh
curl -s http://127.0.0.1:3417/api/verification/<id>
curl -X POST -H 'Origin: http://127.0.0.1:3417' -H 'Content-Type: application/json' \
  -d '{}' http://127.0.0.1:3417/api/verification/<id>/cancel
```

A cancelled or interrupted run can keep real ticket rows, including a committed write whose response was lost, and its outcome stays inconclusive. After a server restart, run `pnpm lab recover <run-id> --json` for any trial left running. Recovery checks the executor's database advisory lock. A live owner keeps the trial, an abandoned execution is marked inconclusive with its original tickets, and a finished execution that's waiting for verification can be graded. The CLI reports active, cancelled or inconclusive as exit 2. Recovery doesn't repeat an ambiguous write.

To shut down, press Ctrl-C and run `pnpm db:stop`. The Compose volume keeps the SQL evidence; keep the checkout's Workflow state directory along with it. Guest containers are ephemeral, and cleaning up a trial's guest locally doesn't require giving the candidate access to Docker.

## Verification commands

```sh
pnpm typecheck
pnpm lint
pnpm test
pnpm test:api
pnpm test:ui
pnpm build
```

Unit tests need a migrated test database, and the API and UI tests need their own running workbench with local execution enabled. Keep regression tests in a separate database, and stop the development worker while testing its lifecycle, because the legacy job suite exercises singleton worker ownership. On a clean clone, recording-specific tests can skip when historical Daily evidence is absent, so check the printed skip count. The [release checks](results.md#release-checks) list the exact test conditions.

For the Docker isolation and mapper tests, pull the pinned image and run `AGENT_LAB_DOCKER_TESTS=1 pnpm test`. To check a proposed mapper on distinct logical operations that share a subject, run `pnpm exec tsx scripts/check-ticket-mapper.ts --tool examples/support-ticket/recorded-candidate.cjs` from the repository root.

## What was tested

The checked configuration is a loopback-only deployment, and the recorded runs used local Docker, so hosted Vercel Sandbox execution is still unverified. The hosted Sandbox adapter, Vercel deployment and remote multi-user API are outside this release, and no verified hard-limit project was set up for a hosted run. A public mode would need authenticated run ownership and separate worker and database credentials.

Agent Lab's original code is [MIT licensed](../../LICENSE). See the [third-party notices](../../THIRD_PARTY_NOTICES.md) for the UI components and other included material.
