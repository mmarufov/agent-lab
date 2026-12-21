# Agent Lab documentation

Start with `npm run demo` to [replay an AI SDK experiment](../examples/vercel-ai/) or [compare a change in your own project](experiments/beta.md). The CLI works locally. You only need the web app for the ticket and deployment workbenches.

## From a failing case to a decision

| Step | Guide | What to look for |
| --- | --- | --- |
| 1 | [Build and run the CLI](experiments/cli.md) | A portable Node.js file or a local package |
| 2 | [Prepare cases](experiments/cases.md) | Tasks with independently checked outcomes |
| 3 | [Connect an agent](experiments/setup.md) | A reviewed adapter and a snapshot of the original |
| 4 | [Test a change](experiments/iteration.md) | Matched trials and the exact cases that changed |
| 5 | [Inspect the report](experiments/report.md) | Answers, tool calls, citations, costs and the candidate diff |
| 6 | [Choose a baseline](experiments/decisions.md) | Why a change was promoted, rejected or held |
| 7 | [Check a release](experiments/beta.md#continuous-checks) | Required conditions, exit codes and JUnit output |

## Run and share safely

- [Review execution](experiments/trust.md) before approving custom host code or a local model.
- [Keep evidence private](experiments/privacy.md) when sharing counts or removing raw logs.
- [Build a release candidate](cli-release.md) and verify the exact download before staging.

## Integration guides

- [Offline SQLite outbox](experiments/effects.md) checks persisted rows when two versions give identical answers.
- [JavaScript frameworks](experiments/frameworks.md) covers LangGraph, OpenAI Agents SDK and Vercel AI SDK with local Ollama on macOS.
- [OpenClaw](experiments/openclaw.md) exercises calendar policies against isolated CalDAV servers. The [saved study](experiments/openclaw/) uses a separate set of requests.
- [Examples by runtime](../examples/) lists dependencies, source and expected outcomes for each integration.

## How the evidence works

Read [the architecture and trust boundary](experiments/architecture.md) before writing a custom adapter. The [Pi efficiency protocol](experiments/protocol.md) describes a matched study. See the [Pi reliability protocol](experiments/pi-reliability-protocol.md) for a different objective.

Reports and evidence may contain source, prompts and tool output. Keep those files private. Verify the producer and review any host code before running a project.

## Workbenches

The [ticket workbench](verification/) checks retries against PostgreSQL rows. See its [design](verification/design.md), [results](verification/results.md) and [operations guide](verification/operations.md). The deployment investigator at `/runs` has its own [historical baseline](CASE_BASELINE.md).

For code locations and tests, see [Contributing](../CONTRIBUTING.md).
