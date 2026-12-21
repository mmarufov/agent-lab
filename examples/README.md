# Examples

[Build the CLI](../README.md#try-the-cli) first. To inspect the calendar comparison without installing anything, [replay the saved moves](../docs/experiments/openclaw/#replay-the-moves) with Node.js 24.

## Start without a model

| Example | Try it | What changes |
| --- | --- | --- |
| [Outbox](effects/) | [Check database writes](../docs/experiments/effects.md) | The same reply hides duplicate receipts in two cases. |
| [Process](process/) | [Run a local function](../docs/experiments/cli.md#run-the-second-integration) | A context edit can omit the evidence needed to answer a question. |
| [Support ticket](support-ticket/) | [Reproduce a lost confirmation](../docs/verification/) | The first write succeeds but its response is lost. The repair must deduplicate the retry without merging distinct requests. |

The first two examples run guests with the macOS sandbox or Docker on Linux. The ticket workbench needs Docker and PostgreSQL.

## Experiments with local models

| Implementation | What the host checks | Saved results |
| --- | --- | --- |
| [Vercel AI SDK](vercel-ai/) | CI verdicts, blocking run IDs and tool responses | [Two tool changes](vercel-ai/#recorded-comparisons) |
| [OpenClaw](openclaw/) | Calendar events, ordered writes and the final reply | [Overlap check](../docs/experiments/openclaw/) |
| [Aider](aider-locks/) | Exact edits to temporary copies of public lockfiles | [Context filter and retry](../docs/experiments/aider.md) |
| [Pi](pi-ci/) | Diagnosis and citations against CI log evidence | [Context reduction](../docs/experiments/results.md) · [Citation repairs](../docs/experiments/pi-reliability.md) |

Each integration has its own runtime requirements. Read its setup guide before downloading models or running code. The published examples are suitable for development and regression checks. Use new, independently labeled cases for claims about unseen tasks.
