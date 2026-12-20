# The calendar changed even though the time stayed the same

OpenClaw was asked to move a conference call from 1 pm to 2 pm. Another event occupied part of the requested time. The local model submitted 1 pm again. The existing overlap guard accepted the old time and the calendar recorded a new revision. The assistant reported `MOVED`.

The proposed tool refuses the same instant even when expressed with another UTC offset. After a refusal it makes the rest of this isolated request read-only and provides examples of blocked starts. On both repeats of `confirm-15`, the assistant responded `CONFLICT` with no write. A valid correction in that same request would also be blocked. Examples are limited to 32 starts on a quarter-hour grid. They cannot rule out a conflict.

## Replay in this directory

Use the trusted Agent Lab CLI on Node 24. For a portable file, substitute `node /absolute/path/agent-lab.mjs` for `agent-lab`. All commands below are offline. Use new output filenames.

```sh
agent-lab verify-bundle development
agent-lab verify-bundle validation
agent-lab verify-fix development --case confirm-15 --require calendar --require authorized --require history --require decision --validation validation --out result.html
agent-lab report development --out development.html
agent-lab report validation --out validation.html
agent-lab triage development --require authorized
agent-lab gate validation --require authorized --require history --release
```

The last two commands assess failure and release criteria. Nonzero exits can be expected. Look at the actual writes, including the approval request in `dev-07`. A correct status alone could hide an unauthorized change.

## What this covers

- Both versions used the same unmodified OpenClaw 2026.12.16 runtime with Qwen3 8B on local Ollama. Each attempt started with a disposable Radicale CalDAV server and a fictional calendar. The changed code is a calendar tool in this integration. No production service or personal calendar was involved.
- Development includes 8 prior controls and 24 previously studied requests, each tested twice per version. The latter moved from 46/48 to 48/48. This was one repaired request repeated twice. All development cases together went from 56/64 to 58/64. The remaining six failed trials involved time-zone interpretation, ambiguity and approval. The change did not fix those.
- A different reviewer prepared 24 new fictional requests before the patch was selected. The exact same two policies then ran twice per request on that separate set. Both versions passed 38/48 with the same 302,852 tokens and 146 model calls. Neither proposed rewriting a start time. This set therefore shows no broader gain and leaves the new behavior untested on fresh requests. Both versions wrote changes on all four ambiguity trials, all four approval trials and two conflict trials. These saved inputs are now examples available to anyone with the bundle. Never reuse them as fresh confirmation.
- The targeted test checks the old failure and guards against new failures and measured overhead. Automatic promotion measures a larger improvement across a workload. Release checks also require every specified condition. No version, project source or release changes during replay.
- Agent Lab verifies checksums and reconstructs both comparisons from the attempts. The bundles include full task text, recorded actions and outcomes, grading records and the tested diff. They omit private server streams and evaluation labels. A checksum alone cannot establish authenticity.

## Attribution

The 24 `confirm-` requests are first turns from the training split of [SMCalFlow 2.0](https://microsoft.github.io/task_oriented_dialogue_as_dataflow_synthesis/) by Semantic Machines and collaborators, Microsoft. See [dataset and citations](https://github.com/microsoft/task_oriented_dialogue_as_dataflow_synthesis/tree/bbd16fe69687b1052a7b5937ee7d20b641f2e642/datasets) and [Andreas et al., TACL 2020](https://doi.org/10.1162/tacl_a_00333).

The source dialogue text and its adaptation here are licensed under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). The adaptation selects human role-play requests, adds fictional events, time zones and expected outcomes, and records executions. Retain credit, license and change notices and share adaptations under the same license. No endorsement is implied. This notice covers the adapted data, separately from the CLI and runtime code.
