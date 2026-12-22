# Examples

Each example compares two versions on the same cases and checks what actually happened. [Build the CLI](../README.md#try-the-cli) first. To inspect the calendar comparison without installing anything, [replay the saved moves](../docs/experiments/openclaw/#replay-the-moves) with Node.js 24.

## Start without a model

| Example | Try it | What it shows |
| --- | --- | --- |
| [Outbox](effects/) | [Check database writes](../docs/experiments/effects.md) | Both versions reply the same way, but one queues duplicate receipts in two cases. |
| [Process](process/) | [Run a local function](../docs/experiments/cli.md#run-the-second-integration) | Trimming the input can drop the evidence needed to answer a question. |
| [Support ticket](support-ticket/) | [Reproduce a lost confirmation](../docs/verification/) | The first write succeeds but its confirmation is lost. The repair must drop the retried duplicate without merging separate requests. |

The first two run guests in the macOS sandbox, or in Docker on Linux. The ticket workbench needs Docker and PostgreSQL.

## Experiments with local models

| Implementation | What the host checks | Saved results |
| --- | --- | --- |
| [Vercel AI SDK](vercel-ai/) | CI verdicts, blocking run IDs and tool responses | [Two tool changes](vercel-ai/#recorded-comparisons) |
| [OpenClaw](openclaw/) | Calendar events, ordered writes and the final reply | [Overlap check](../docs/experiments/openclaw/) |
| [Aider](aider-locks/) | Exact pin edits on disk, checked against public lockfiles | [Context filter and retry](../docs/experiments/aider.md) |
| [Pi](pi-ci/) | Diagnosis and citations against CI log evidence | [Context reduction](../docs/experiments/results.md) · [Citation repairs](../docs/experiments/pi-reliability.md) |

Each integration has its own runtime requirements, so read its setup guide before downloading models or running code. The published cases suit development and regression checks, but claims about unseen tasks need new, independently labeled cases.
