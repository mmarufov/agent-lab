# Running the ticket workbench

## Local deployment

Build and serve from the full checkout. The CLI, server and worker expect the repository root as their working directory. Keep the editable fixture and the model/verifier source alongside the build: run identity includes source digests. First [install the dependencies, pull the guest image and start the database](README.md#reproduce-the-failure-and-replay-the-repair). Then run the following commands.

```sh
pnpm db:migrate
pnpm build
LAB_LOCAL_EXECUTION=1 WORKFLOW_TARGET_WORLD=local \
  WORKFLOW_LOCAL_BASE_URL=http://127.0.0.1:3417 \
  pnpm exec next start --hostname 127.0.0.1 --port 3417
```

Stop the development server before serving the production build on the same port. Ticket workflows run in the Next.js process. To execute legacy investigations, separately run `pnpm lab:worker` in the checkout with the same `.env.local`. The development command `pnpm dev:lab` migrates the database and starts both components.

| Setting | Purpose |
| --- | --- |
| `DATABASE_URL` | Local PostgreSQL connection from `.env.local`. The dedicated Compose volume belongs to project `agent-lab-verification`. |
| `LAB_BASE_URL` | Loopback origin used by CLI, browser tests, and workbench startup. Default in the example is `http://127.0.0.1:3417`. |
| `LAB_LOCAL_EXECUTION` | Set to `1` to enable local mutations in a production build. Set to `0` for a read-only web viewer. |
| `WORKFLOW_TARGET_WORLD`, `WORKFLOW_LOCAL_BASE_URL` | Scope these to the **ticket Next.js process**. The development launcher sets them. Legacy Eve tests run their own local worlds on ephemeral ports. |
| `WORKFLOW_LOCAL_DATA_DIR` | Optional ticket server override. The default is this checkout's ignored `.workflow-data/`. Keep it when restarting. |
| Ollama | Optional generation service at `127.0.0.1:11434`. The repair harness explicitly selects the local endpoint. There is no paid fallback. |

The hosted Sandbox adapter, Vercel deployment, and remote multi-user API are outside this release. A verified hard-limit project was not established for a hosted run. Public mode would require authenticated run ownership and separate worker and database credentials. The checked configuration is a loopback-only deployment.

## Inspect, cancel and retain evidence

Open a run by its SQL ID under `/verification/<id>`. Live details use saved events and an SSE connection. Close and reopen the page to reconnect. A cancelled or interrupted run can retain real ticket rows, including a committed write whose response was lost. Its outcome remains inconclusive. The CLI connects to the local HTTP API and can be used headlessly in CI.

```sh
curl -s http://127.0.0.1:3417/api/verification/<id>
curl -X POST -H 'Origin: http://127.0.0.1:3417' -H 'Content-Type: application/json' \
  -d '{}' http://127.0.0.1:3417/api/verification/<id>/cancel
```

Shutdown with Ctrl-C and `pnpm db:stop`. The Compose volume retains SQL evidence. Preserve the checkout's Workflow state directory with it. Guest containers are ephemeral. Local cleanup of a trial's guest does not require granting the candidate access to Docker.

## Verification commands

```sh
pnpm typecheck
pnpm lint
pnpm test
pnpm test:api
pnpm test:ui
pnpm build
```

Unit tests require a migrated test database; API and UI tests need their own running workbench with local execution enabled. Keep regression tests in a separate database and stop the development worker while testing its lifecycle, since the legacy job suite exercises singleton worker ownership. For a clean clone, recording-specific tests can skip when historical Daily evidence is absent. Check the printed skip count. See the results for the exact release test conditions.

After restarting a server, run `pnpm lab recover <run-id> --json` for a trial left running. Recovery checks the executor's database advisory lock. A live owner keeps the trial; an abandoned execution is marked inconclusive with its original tickets; a finished execution awaiting verification can be graded. The CLI reports active, cancelled or inconclusive as exit 2. Recovery does not repeat an ambiguous write.

For the Docker isolation and mapper tests, run `AGENT_LAB_DOCKER_TESTS=1 pnpm test` after pulling the pinned image. To check a proposed mapper on distinct logical operations that share the same subject, run `pnpm exec tsx scripts/check-ticket-mapper.ts --tool examples/support-ticket/recorded-candidate.cjs` from the repository root.

## What was tested

The recorded runs used local Docker. Hosted Vercel Sandbox execution remains unverified. Agent Lab's original code is [MIT licensed](../../LICENSE). See [third-party notices](../../THIRD_PARTY_NOTICES.md) for the UI components and other included material.
