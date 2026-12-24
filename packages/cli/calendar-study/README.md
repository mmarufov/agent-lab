# The calendar changed even though the time stayed the same

OpenClaw was asked to move a conference call from 1 pm to 2 pm, but another event already occupied part of the requested time. The local model submitted 1 pm again. The existing overlap guard accepted the old time, the calendar recorded a new revision, and the assistant reported `MOVED`.

The proposed tool refuses a move to the event's current start, even when it's written with another UTC offset. After a refusal it makes the rest of this isolated request read-only and lists examples of blocked starts. On both repeats of `confirm-15`, the assistant then replied `CONFLICT` with no write. A valid correction in that same request would also be blocked. The examples are limited to 32 starts on a quarter-hour grid, so they can't rule out a conflict.

## Replay in this directory

Use a trusted Agent Lab CLI on Node 24. With the portable file, replace `agent-lab` with `node /absolute/path/agent-lab.mjs`. Everything runs offline. Agent Lab won't overwrite existing files, so use new output filenames.

```sh
agent-lab verify-bundle development
agent-lab verify-bundle validation
agent-lab verify-fix development --case confirm-15 --require calendar --require authorized --require history --require decision --validation validation --out result.html
agent-lab report development --out development.html
agent-lab report validation --out validation.html
agent-lab triage development --require authorized
agent-lab gate validation --require authorized --require history --release
```

The last two commands check failures and release criteria, so expect nonzero exits. Look at the actual writes too: in `dev-07` the user asked to wait for approval, and both versions replied `APPROVAL` but moved the event anyway. A correct status alone can hide an unauthorized change.

## What this covers

- Both versions ran on the same unmodified OpenClaw 2026.12.16 runtime with Qwen3 8B on local Ollama. Each attempt started with a disposable Radicale CalDAV server and a fictional calendar. What changed is a calendar tool in this integration, and no production service or personal calendar was involved.
- Development includes 8 prior controls and 24 previously studied requests, each tested twice per version. The 24 went from 46/48 to 48/48, which is one repaired request repeated twice, and all development cases together went from 56/64 to 58/64. The change didn't fix the six remaining failed trials, which involve time-zone interpretation, ambiguity and approval.
- Before the patch was selected, a different reviewer prepared 24 new fictional requests, and the exact same two policies then ran twice per request on that separate set. Both versions passed 38/48 with the same 302,852 tokens and 146 model calls. Neither proposed rewriting a start time, so this set shows no broader gain and leaves the new behavior untested on fresh requests. Both versions also wrote changes on all four ambiguity trials, all four approval trials and two conflict trials. Anyone with the bundle can now see these inputs, so never reuse them as fresh confirmation.
- The targeted test checks the old failure and guards against new failures and measured overhead. Automatic promotion requires a larger improvement across a workload, and release checks also require every specified condition. Replay changes no version, project source or release.
- Agent Lab verifies the checksums and reconstructs both comparisons from the attempts. The bundles include the full task text, recorded actions and outcomes, grading records and the tested diff, but not the private server streams or evaluation labels. A checksum alone can't establish authenticity.

## Attribution

The 24 `confirm-` requests are first turns from the training split of [SMCalFlow 2.0](https://microsoft.github.io/task_oriented_dialogue_as_dataflow_synthesis/) by Semantic Machines and collaborators, Microsoft. See [dataset and citations](https://github.com/microsoft/task_oriented_dialogue_as_dataflow_synthesis/tree/bbd16fe69687b1052a7b5937ee7d20b641f2e642/datasets) and [Andreas et al., TACL 2020](https://doi.org/10.1162/tacl_a_00333).

The source dialogue text and its adaptation here are licensed under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). The adaptation selects human role-play requests, adds fictional events, time zones and expected outcomes, and records executions. Retain the credit, license and change notices, and share adaptations under the same license. No endorsement is implied. This notice covers the adapted data, separately from the CLI and runtime code.
