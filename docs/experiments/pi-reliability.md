# Pi citation reliability experiment

Keep the default unchanged. The [citation extension](../../examples/pi-ci/citations/index.ts) corrects misplaced line IDs in Pi's answers without another model call. It repaired five line IDs across four answers, but only one additional answer passed every check. The repairs cost no extra model tokens. The observed 9.1% relative gain in verified answers fell short of the locked 20% target, and a single successful repair on one repository is weak evidence of a general gain.

## One corrected diagnosis

On a [Grafana Tempo build](https://github.com/grafana/tempo/actions/runs/50055774046/job/154313509933), Pi identified two Go compiler errors. Its first citation pointed to the package heading, and the second pointed to the first error. The extension kept both file paths, both diagnostic quotes and the outcome intact and moved only the references.

| Diagnostic in the prepared log | Original Pi | With extension |
|---|---|---|
| `func_replace_all_matches.go:47:27` | L0241 | L0242 |
| `func_replace_match.go:46:27` | L0242 | L0243 |

The L IDs are rows in the numbered log, and the Go source locations inside the quotes didn't change. Both diagnostics concerned `undefined: glob.Glob`. The correction worked because each quote matched exactly one complete line that Pi had read. Three other answers got more accurate references but still failed on outcome or relevance, since the extension can't repair a faulty diagnosis.

## Complete replication

On December 19, 2026, Agent Lab ran Pi 1.10.0 with local Ollama Qwen3 8B in 96 fresh, interleaved sessions: each version ran the same 16 public CI jobs three times. The original executable had no extensions, and the candidate loaded only the citation extension. An earlier experiment with [CI windows](results.md) tested a different change.

| Metric | Original Pi | Pi with extension |
|---|---:|---:|
| Verified answers | 11/48 | 12/48 |
| Correct diagnoses by the task rubric | 18/48 | 18/48 |
| Answers passing every citation check | 11/48 | 12/48 |
| Unsupported flags | 31 | 30 |
| Format compliant | 32 | 32 |
| Quoted text absent at the cited location | 17/62 | 12/62 |
| Model calls | 99 | 99 |
| Tool calls | 51 | 51 |
| Total provider tokens | 604,574 | 604,574 |
| Tokens per verified answer | 54,961 | 50,381 |
| Total measured time | 2,703.8 s | 2,700.0 s |

There was one win (job-07, trial 3), 47 ties and no losses or new unsupported flags. Verified answers on failed jobs rose from 8 to 9 of 36. Both versions verified just 1 of 6 healthy controls and 2 of 6 deliberate cutoffs, and six attempts in each version reached the output limit and failed. The sample included CI policy checks and a 28 KiB cap, so these results don't establish performance on large logs or other Pi tasks.

The verified rate changed by +2.08 percentage points. The exploratory 95% interval, from resampling 16 whole repository groups, was 0 to +6.25 points, so the lower bound didn't clear zero. Tokens per verified result fell 8.33% only because one more answer passed, while total usage stayed flat. The 0.14% time difference is too small to support a speed claim. The comparison rejected adoption.

All 48 pairs matched on normalized request digests, original model drafts and usage, and all 198 provider calls were accounted for, with no HTTP errors, input truncation or context shifts. This was live inference in both versions. The independent checker also scored the original draft of each candidate response against the same evidence and reproduced the single gain. An AI reviewer, blind to version and rubric, assessed 49 distinct answer cards. It accepted all verified answers and 19 additional responses across both versions, including a repaired `unzip` answer whose extra exit-code citation the strict grader rejected. The frozen verdict uses the original grader.

## Earlier interrupted study

The first reliability study hit a verifier subprocess timeout after a complete response, and then the laptop hibernated during another response. It remains inconclusive. Across 46 fully scored pairs, verified answers rose from 15 to 18 with zero losses, and both versions had 30 correct diagnoses and 638,973 tokens. Two gains on [FastAPI](https://github.com/fastapi/fastapi/actions/runs/49737296359/job/153217354212) corrected line 218 to 219. A blind reviewer disputed a third, on [Storybook](https://github.com/storybookjs/storybook/actions/runs/50014605452/job/154173167312), because the affected operation was unclear. The candidate's full token total is unknown.

No trial was rerun. Instead, before opening those scores, the operator locked a separate replication on 16 different repositories under the original [protocol](pi-reliability-protocol.md) with a new holdout. The extension, empty parent, task, model, adapter, grader, decision function and thresholds stayed fixed. The host gained asynchronous grading and an optional pause between attempts, and neither changed Pi. The two studies are reported separately.

## Evidence and inspection

| Record | Interrupted study | Complete replication |
|---|---|---|
| Comparison | `cmp-5586b4e810b196a9151c421d` | `cmp-7fdd8468967fc6546cbab0fa` |
| SHA-256 of exported comparison | `7a3573ed27cdecb6175929b8eef6ad6a3a4039bdd2741857033d4d20587ca749` | `30811eee4ee47578234bb4b17e48b29d43a0561f1b04638ac2de86e738d6b5fb` |
| Frozen sample commitment | `04d7d9f4f5ba00c8ea93f390d2e72b671d3863cec4b142f27bf4f909ea784e4b` | `ea263e39dd7fa809a859d4bdd55be7e8194274b7f802a74dd209c28073622d63` |

Both studies used candidate SHA-256 `cb8a6cad0034ed3c84de770113d0dae0034a815c61bf4ff33cf3626281569b0f`. With a local bundle, use `agent-lab verify-bundle DIR` to recompute the decision and `agent-lab report DIR --out report.html` to review the traces. The [independent audit](../../examples/pi-ci/recompute.mjs) also needs the separate host-only case directory to regrade answers. Keep the CI logs, private labels, Pi installation and model outside the package. See [setup and commands](../../examples/pi-ci/README.md#test-the-citation-extension).
