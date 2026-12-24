# Local verification results

These are the local runs behind the ticket workbench, recorded December 10, 2026 (Asia/Dushanbe) on one machine with a local Docker daemon, a simulated ticket service backed by PostgreSQL and a deterministic model fixture. Durations are wall-clock trial durations saved by the controller, including guest execution and verification. The runs below used a warm local Next.js development server.

## Original failure and repair

In the baseline, the agent reported that it created one ticket, and its final answer named an actual row, but the first write had also committed and left a second row for the same request. The baseline passed four of six assertions and failed ticket count and response accuracy.

The passing candidate came from libfx 0.0.19 talking to local Ollama `qwen3:latest`. It supplied the operation identity on the first call and the retry, and its fresh replay recorded one fault, two attempts, one ticket and six passing assertions.

| Original live experiment | Observed |
| --- | --- |
| Baseline | `e9f615ba-57de-4589-887f-09cf12b12080`, two records, 607 ms |
| Generated proposal | `ebb68cd4-9cc7-4c42-8d89-a734be518ddb`, 2.941 s |
| Provider-reported generation usage | 1,916 input, 58 output, 263 cached input tokens |
| Candidate replay | `b5befae4-ccdd-4922-89b6-997a5957bb36`, one record, 516 ms |
| Candidate SHA-256 | `85c9b21aca1cefb69e4afbcb03f184a40d773063d9ae8e7bd1ecb6ff0d678933` |

Generation was exploratory. The persisted baseline has seven generation attempts: one stream failure, two candidates that errored in the guest, three Qwen candidates that still failed verification, and the final passing proposal. The provider configuration and prompt changed during development, so this sequence isn't a controlled estimate of model repair success. An earlier pilot also produced a key that varied by attempt. On a later runtime-bound baseline, three more live Qwen suggestions were each executed and failed the same scenario. The accepted source is archived exactly as returned and stayed reproducible, but treat any new local generation as an experiment that may need another proposal and replay.

Evidence: [Baseline](evidence/baseline.json) · [Generated diff and token report](evidence/proposal.json) · [Verified replay](evidence/candidate.json) · [Held-out checks](evidence/held-out.json)

## Repeated pairs

We launched 20 fresh baselines and 20 fresh candidate runs in sequence against the same scenario through the local API, and every pair matched scenario, model and verifier digests. No live model was sampled during these trials, so the counts measure deterministic replay consistency for this scenario.

| Measurement | Baseline | Generated candidate |
| --- | ---: | ---: |
| Passed independent verification | 0/20 | 20/20 |
| Persisted tickets per run | 2 | 1 |
| Runs receiving exactly one fault | 20/20 | 20/20 |
| Runs making two tool attempts | 20/20 | 20/20 |
| Inconclusive runs | 0 | 0 |
| Median duration | 368.5 ms | 366.5 ms |
| Min–max duration | 350–525 ms | 349–429 ms |

The small timing difference doesn't establish a speedup, and the fixture doesn't report measured token use or model cost. In a separate held-out check, the generated mapper preserved the subject, kept the key stable across attempts, and used different keys for independent tasks with identical text. A database integration test separately exercised concurrent calls from independent SQL connections. See [all 20 pairs, including run IDs and hashes](evidence/pairs.jsonl).

A second series replayed the archived candidate after we added a fault-service/runtime fingerprint. All 20 fresh baselines failed with two tickets and all 20 candidates passed with one, every run again recorded two attempts and one fault, and all 20 pairs matched runtime, scenario, model and assertion digests. Median baseline and candidate durations were 374.5 ms and 366.5 ms. The fingerprint covers the ticket service and guest launcher sources, the pinned container reference, Node and PostgreSQL versions, and installed AI SDK, Workflow, Next.js, pg and Zod versions. Original runs stay readable with their originally recorded fields, but admitting a new replay requires a current fingerprint. See the [runtime-bound pairs](evidence/runtime-bound-pairs.jsonl).

## Recovery

We killed a production server after the first ticket committed, while its second guest was waiting. Restarting the local server and explicitly recovering the trial kept the original ticket ID and marked the interrupted execution inconclusive. The running container disappeared about six seconds after the kill, and a separate cancellation trial kept its single committed row. See the [process-interruption evidence](evidence/worker-interruption.json).

## Release checks

| Check | Result |
| --- | --- |
| Vitest, including SQL migrations, concurrency, runtime fingerprint and Docker isolation | 464 passed across 37 files, zero skips |
| HTTP API suite and separate HTTP smoke | 23 tests passed, zero skips; smoke passed |
| Playwright | 25 legacy browser tests and two verification workbench tests passed |
| Static and build checks | Web, contracts, lab and Eve type checks, ESLint, and the Next.js production build passed |
| Clean checkout | Frozen install, pinned image, dedicated PostgreSQL volume, migration and local launch passed using pnpm 12.9.1 and Node 24.24.0 |
| Clean CLI and browser replay | Baseline exited 1 with two tickets, archived candidate exited 0 with one, and compare exited 0. Chrome displayed both receipts and the real diff. The TypeScript integration separately reproduced the failure. |

The full suite ran with a separate database, Docker tests enabled and a read-only copy of the archived Daily recording. The real termination and cancellation checks used a separate local production server and Workflow store. No paid model request or cloud deployment was needed.
