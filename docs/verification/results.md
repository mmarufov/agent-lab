# Local verification results

Recorded December 10, 2026 (Asia/Dushanbe). One machine, a local Docker daemon, a simulated ticket service backed by PostgreSQL, and a deterministic model fixture. Durations are wall-clock trial durations saved by the controller, including guest execution and verification. The runs below used a warm local Next.js development server.

## Flagship

The agent reported that it created one ticket. Its final answer named an actual row. The first write had also committed, leaving a second row for the same request. The baseline passed four of six assertions and failed ticket count and response accuracy.

The passing candidate came from libfx 0.0.19 talking to local Ollama `qwen3:latest`. It supplied the operation identity on the first call and the retry. The fresh replay recorded one fault, two attempts, one ticket, and six passing assertions.

| Original live experiment | Observed |
| --- | --- |
| Baseline | `e9f615ba-57de-4589-887f-09cf12b12080`, two records, 607 ms |
| Generated proposal | `ebb68cd4-9cc7-4c42-8d89-a734be518ddb`, 2.941 s |
| Provider-reported generation usage | 1,916 input, 58 output, 263 cached input tokens |
| Candidate replay | `b5befae4-ccdd-4922-89b6-997a5957bb36`, one record, 516 ms |
| Candidate SHA-256 | `85c9b21aca1cefb69e4afbcb03f184a40d773063d9ae8e7bd1ecb6ff0d678933` |

Generation was exploratory. The persisted baseline has seven generation attempts: one stream failure, two candidates that errored in the guest, three Qwen candidates that still failed verification, and the final passing proposal. The provider configuration and prompt evolved during development. This sequence is not a controlled estimate of model repair success. The accepted source is archived exactly as returned. An earlier pilot also produced a key that varied by attempt.

[Baseline](evidence/baseline.json) · [Generated diff and token report](evidence/proposal.json) · [Verified replay](evidence/candidate.json) · [Held-out checks](evidence/held-out.json)

## Repeated experiment

Sequentially launched 20 fresh baselines and 20 fresh candidate runs against the same scenario through the local API. Every pair matched scenario, model and verifier digests. There was no live model sampling during these trials. The count measures deterministic replay consistency for this scenario.

| Measurement | Baseline | Generated candidate |
| --- | ---: | ---: |
| Passed independent verification | 0/20 | 20/20 |
| Persisted tickets per run | 2 | 1 |
| Runs receiving exactly one fault | 20/20 | 20/20 |
| Runs making two tool attempts | 20/20 | 20/20 |
| Inconclusive runs | 0 | 0 |
| Median duration | 368.5 ms | 366.5 ms |
| Min–max duration | 350–525 ms | 349–429 ms |

The small timing difference does not establish a speedup. The fixture does not report measured token use or model cost. In a separate held-out check, the generated mapper preserved the subject, kept the key stable across attempts, and used different keys for independent tasks with identical text. A database integration test separately exercised concurrent calls from independent SQL connections. [All 20 pairs, including run IDs and hashes](evidence/pairs.jsonl)

## Recovery

A production server was killed after the first ticket committed, while its second guest was waiting. Restarting the local server and explicitly recovering the trial retained the original ticket ID and marked the interrupted execution inconclusive. The running container disappeared about six seconds after the kill. A separate cancellation trial retained its single committed row. [Process-interruption evidence](evidence/worker-interruption.json)

