# Pi CI diagnosis experiment

Keep the baseline. The proposed [Pi extension](../../examples/pi-ci/candidate/index.ts), which trims large CI log reads, cut tokens per verified answer by 24.64% against a 25% target. Correct answers declined, one job lost two verified answers and four pairs gained unsupported claims. The exploratory 95% interval runs from a 28.92% increase to a 50.28% reduction, so this sample can't establish a reliable improvement.

## What changed

Codex operated the CLI with this task from the product brief:

> Use Agent Lab to investigate why my agent spends so many tokens, make a real change, and prove whether it helped without sacrificing accuracy.

Pi, the target agent, always received [this diagnosis request](../../examples/pi-ci/task.txt) and chose its own tools. On Grafana, the baseline returned 47,484 characters in one read and spent 31,120 tokens. It could also fail by answering without gathering evidence: on Jellyfin it used 2,370 tokens, made no tool calls and failed verification. So lower usage alone was an unsafe objective.

The [baseline entry](../../examples/pi-ci/baseline.ts) is empty, meaning no extension. V1 kept the numbered rows near diagnostics, tracebacks and step boundaries plus the beginning and end of the log, and marked each gap. A read with an explicit positive offset still returned the original text. A cheap diagnostic grep with two context lines exposed every mandatory fact on six development inputs but missed both controls. The V1 full-read probe missed one healthy summary, so V2 added only cleanup and teardown boundaries to the signal expression, and all eight full-read probes then included the required rows. That only tests availability. Pi still had to request and cite the rows.

| Development version | Tokens | Correct | Citations | Verified | Format | Unsupported | Model / tool calls | Time |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Baseline | 94,392 | 3 | 1 | 1 | 6 | 7 | 17 / 9 | 512.3 s |
| V1 | 82,869 | 3 | 2 | 2 | 5 | 6 | 17 / 9 | 490.7 s |
| V2 | 91,693 | 4 | 2 | 2 | 7 | 6 | 19 / 11 | 503.2 s |

Both candidates reused the original eight baseline attempts, and each comparison had one win, seven ties and zero losses. Estimated reductions per verified result were 56.10% for V1 and 51.43% for V2, with both intervals undefined. V1 gained Jellyfin. V2 gained Mocha but lost Jellyfin relative to V1. V1 had the better token ratio, but restoring mandatory evidence took priority over that tiebreaker, so its known omission made it unsuitable. With no further supported change to retrieval, V2 was frozen for one held-out test, without a recommendation to install.

## Final evaluation

Each of 16 jobs from different repositories got three fresh sessions per version, with the trial order reversed on the second repeat. All 96 attempts settled with known usage, including six responses that reached the output limit. No timeout, missing attempt, reroll or pilot result entered the comparison. The [protocol](protocol.md) fixed the paired gate and whole-repository resampling before tuning.

| Measure | Baseline | V2 |
|---|---:|---:|
| Correct outcome and required facts | 22 / 48 | 17 / 48 |
| Citations passed | 11 / 48 | 12 / 48 |
| Verified | 11 / 48 | 12 / 48 |
| Format passed | 29 / 48 | 27 / 48 |
| Unsupported flags | 33 | 34 |
| Abstentions | 5 | 8 |
| Input excluding cached tokens | 719,719 | 576,142 |
| Cache read / write | 146,150 / 0 | 127,423 / 0 |
| Output | 89,721 | 82,050 |
| Total provider tokens | 955,590 | 785,615 |
| Tokens on unverified attempts, included above | 804,530 | 670,222 |
| Tokens per verified answer | 86,871.82 | 65,467.92 |
| Model calls / tool calls | 107 / 59 | 99 / 51 |
| Total execution time | 4,460.7 s | 3,874.4 s |
| Median time per attempt | 86.9 s | 66.5 s |
| Output limits / timeouts | 4 / 0 | 2 / 0 |

The primary measure is `100 × (1 − (785615 / 12) / (955590 / 11))`. Leaving out the largest log (Polars) gives 25.39%, with the same regression. Total provider tokens fell 17.79%. There's no dollar estimate, and equal observations wouldn't demonstrate equivalent accuracy.

The apparent gain came from the abstention controls. The two deliberately cut prefixes went from 3/6 to 5/6 verified, and the successful jobs stayed at 1/6. On the 12 complete failed jobs, verification fell from 7/36 to 6/36. Restricting the ratio to those jobs gives 735,724 / 7 versus 626,952 / 6, a 0.58% reduction. That's a descriptive subgroup check, not a replacement for the primary measure.

| Numbered source size | Pairs | Verified, baseline → V2 | Total tokens, baseline → V2 |
|---|---:|---:|---:|
| Under 4 KiB | 6 | 3 → 5 | 45,112 → 51,277 |
| 4 to under 32 KiB | 24 | 8 → 7 | 406,891 → 268,561 |
| 32 KiB or more | 18 | 0 → 0 | 503,587 → 465,777 |

The extension returned excerpts in 22/48 candidate attempts. The two cutoff controls were below the hook's minimum size, so their improvement can't be attributed to shorter reads. Six attempts in each version made no tool call. Even with comparable configuration, model choices and timing can differ.

## All paired jobs

Each three-character sequence gives the verified outcome on trials 1, 2 and 3, where 1 means verified. Logs at the linked public jobs may expire. [Source metadata](sources.json) records the original and numbered input digests, redaction positions and cutoff lengths.

| Job | Repository | Input | Bytes | Baseline | V2 | Tokens, baseline → V2 |
|---|---|---|---:|---:|---:|---:|
| job-01 | [pydantic/pydantic](https://github.com/pydantic/pydantic/actions/runs/48049593413/job/147419538574) | failed | 13,055 | `100` | `010` | 32,633 → 26,127 |
| job-02 | [redis/redis](https://github.com/redis/redis/actions/runs/48009804876/job/147284706172) | cut at 51 | 3,150 | `010` | `110` | 16,532 → 30,381 |
| job-03 | [apache/spark](https://github.com/apache/spark/actions/runs/48664514926/job/149573944773) | failed | 17,636 | `011` | `000` | 56,622 → 26,024 |
| job-04 | [expressjs/body-parser](https://github.com/expressjs/body-parser/actions/runs/47152681715/job/144418136713) | healthy | 53,637 | `000` | `000` | 103,880 → 71,528 |
| job-05 | [earendil-works/pi](https://github.com/earendil-works/pi/actions/runs/48548729755/job/149159704809) | failed | 62,828 | `000` | `000` | 26,575 → 53,136 |
| job-06 | [golang/go](https://github.com/golang/go/actions/runs/45862935628/job/140058368845) | failed | 26,052 | `000` | `000` | 68,534 → 36,160 |
| job-07 | [sympy/sympy](https://github.com/sympy/sympy/actions/runs/48605344821/job/149362600096) | failed | 38,097 | `000` | `000` | 89,457 → 54,354 |
| job-08 | [moby/moby](https://github.com/moby/moby/actions/runs/48611395343/job/149384404207) | failed | 5,742 | `111` | `111` | 33,157 → 20,249 |
| job-09 | [date-fns/date-fns](https://github.com/date-fns/date-fns/actions/runs/44257879786/job/134643836469) | healthy | 28,144 | `100` | `100` | 70,874 → 35,858 |
| job-10 | [pola-rs/polars](https://github.com/pola-rs/polars/actions/runs/48580043439/job/149270977279) | failed | 86,256 | `000` | `000` | 64,577 → 60,408 |
| job-11 | [duckdb/duckdb](https://github.com/duckdb/duckdb/actions/runs/48669184047/job/149592955719) | failed | 70,037 | `000` | `000` | 114,513 → 119,968 |
| job-12 | [bitcoin/bitcoin](https://github.com/bitcoin/bitcoin/actions/runs/48153905805/job/147787996773) | failed | 16,720 | `010` | `010` | 54,027 → 32,844 |
| job-13 | [nodejs/node](https://github.com/nodejs/node/actions/runs/48612168624/job/149387162727) | failed | 30,974 | `000` | `000` | 51,609 → 46,080 |
| job-14 | [microsoft/playwright](https://github.com/microsoft/playwright/actions/runs/48661679576/job/149564817488) | failed | 21,898 | `000` | `001` | 39,435 → 45,219 |
| job-15 | [vitest-dev/vitest](https://github.com/vitest-dev/vitest/actions/runs/48074154079/job/147504712030) | failed | 79,582 | `000` | `000` | 104,585 → 106,383 |
| job-16 | [apache/arrow](https://github.com/apache/arrow/actions/runs/48566768723/job/149223556394) | cut at 38 | 2,974 | `110` | `111` | 28,580 → 20,896 |

There were four paired wins, 41 ties and three losses. Eight ties were verified on both sides and 33 failed on both. The losses were job-01 trial 1 and job-03 trials 2 and 3, though Pydantic recovered on trial 2. The other wins were job-02 trial 1, job-14 trial 3 and job-16 trial 3. Verified counts by repeat were 4 → 4, 5 → 5 and 2 → 3.

The Spark losses don't demonstrate that the extension hid the diagnostic. In job-03 trial 2, the candidate spent 11,240 tokens against the baseline's 21,234. The tool results and the requests to Ollama both contained the diagnostic at L0174, but the candidate attached its quote to L0173, which contained a summary. Trial 3 repeated the line error and added fields outside the answer contract. The new unsupported flags came from these two attempts and from job-05 trials 2 and 3, the Pi repository's job, which had no verified answers in either version.

## Limits and independent checks

The [grader](../../examples/pi-ci/grade.mjs) requires extractive evidence, so an unsupported flag can mean a wrong line, an extra quote outside the rubric or an invalid response. It doesn't establish fabrication by itself. A second reader assessed 77 unique answer cards without access to version, score or rubric, and judged 20 supported, 30 partial and 27 unsupported. Mapped back to all attempts, the reader accepted 13 responses that the contract rejected and marked two verified Spark responses partial for omitting a page-limit detail. The frozen grades remain the basis for the verdict.

An independent replay recalculated all 96 grades, matched 48 pairs and reproduced the verdict and interval. The curator checked 63 linked references against the original lines, returned results and recorded requests, including the 27 supporting the 23 verified answers. All 110 tool responses matched the text in the recorded requests, which establishes delivery to the endpoint but not what the model retained or used. Dedicated server logs showed eight input truncations and seven context shifts across 15 attempts, none of which earned verification. The model was warm from the start, and all 206 provider responses reported some cached input. Timing is local and includes guest startup.

The curator lost a temporary encryption key between sessions. Before any final run, the data was reacquired using the original public sources, rubric and selection, and the recovered 16 cases and 58 selection ledgers reconstructed the exact pre-tuning plaintext SHA-256. Both receipts and the release record are preserved privately. This is a consistency check, with no external timestamp or signature. The sample is also purposive, two controls are artificial and the independent reviewer didn't fully reannotate every source before locking. See [curation and access limits](../../examples/pi-ci/CURATION.md).

## Reproduction and record identity

This local run on 2026-12-19 in Asia/Dushanbe used a working tree based on `8d96044b3fa3efd857aa5b33c7b1d8ad8e4b1bc1`, with the tested changes uncommitted at collection. Pi 1.10.0 ran with Node 24.24.0, Ollama 0.40.16 and Qwen3 8B digest `500a1f067a9f782620b40bee6f7b0c89e17ae61f686b92c24933e4ca4b2b8b41`. The recorder checked the 32,768-token active context, four read-only tools and a 2,048-token output limit per call. The final series took 2 h 19 min 2 s on this Mac. See [runtime setup and third-party terms](../../examples/pi-ci/README.md).

| Record | Value |
|---|---|
| Baseline parent, empty file | `e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855` |
| V1, based on empty entry | `68541a08e66bf47dc636b2165fab30ae7fda5da7fe16f60e0c442a3e9156c435` |
| V2, one expression change from V1 | `9e6204c9661e5c067a2907d1a90b43734c080ce5e92550ca22f9f2e8d2a7a9e5` |
| Final collector tarball | `1c15e72c9cb2d8a326b57811d1decc1f2d5a60ad1d720904470690c86d707864` |
| Final paired runs | `exp-550ed054-e748-4f1a-92c3-2e5f651e14a7` and `exp-3b40acd7-3ab3-43c5-9076-9fba7e14bec6` |
| Comparison | `cmp-0c35bf636eb8f9dcfc2f85f2` |
| Comparison JSON SHA-256 | `46fb81cb8ec55138da5a8a17e7ae2d392623c768d69c6add5b05d58720162937` |

The development versions all used the same earlier recorder, and the host later verified their attempt hashes and rebound them to their manifests, preserving the original records. Both final versions used the stricter recorder. The installed collector stored the paired IDs in separate files, and both copies, the order, the source lock and the timestamps matched on independent replay. New packages also bind the pair inside both manifests and require that binding for approval. The original adverse decision replays unchanged.

The CLI package omits Pi's raw logs and the final grading rubrics, and any future claim needs a fresh, untouched evaluation set. With authorized private inputs and an exported directory, run these commands offline:

```sh
agent-lab verify-bundle "$BUNDLE"
agent-lab report "$BUNDLE" --out reviewed.html
node examples/pi-ci/recompute.mjs "$BUNDLE" "$CASES"
```
