# Agent Lab documentation

New here? Run `npm run demo` from the repository root to replay the [Vercel AI SDK experiment](../examples/vercel-ai/), then [compare a change in your own project](experiments/beta.md). Everything below uses the local CLI. You only need the web app for the ticket and deployment workbenches.

## From a failing case to a decision

| Step | Guide | What you get |
| --- | --- | --- |
| 1 | [Build and run the CLI](experiments/cli.md) | A portable Node.js file or a local package |
| 2 | [Prepare cases](experiments/cases.md) | Tasks with independently checked outcomes |
| 3 | [Connect an agent](experiments/setup.md) | A reviewed adapter and a snapshot of the original |
| 4 | [Test a change](experiments/iteration.md) | Matched trials and the exact cases that changed |
| 5 | [Read the report](experiments/report.md) | Answers, tool calls, citations, costs and the candidate diff |
| 6 | [Choose a baseline](experiments/decisions.md) | Why a change was promoted, rejected or held |
| 7 | [Check a release](experiments/beta.md#continuous-checks) | Required conditions, exit codes and JUnit output |

## Safety and privacy

- [Trust](experiments/trust.md): what runs, and what to review before you approve custom host code or a local model.
- [Privacy](experiments/privacy.md): what reports contain, how to share counts and how to remove raw logs. Reports and evidence can include source, prompts and tool output, so keep them private.
- [Releases](cli-release.md): how to build a release candidate and verify the exact download before staging it.

## Integrations

- [Offline SQLite outbox](experiments/effects.md): checks the rows each version wrote, which matters when both give the same answer.
- [JavaScript frameworks](experiments/frameworks.md): LangGraph, OpenAI Agents SDK and Vercel AI SDK with local Ollama on macOS.
- [OpenClaw](experiments/openclaw.md): tests calendar policies against isolated CalDAV servers. The [saved study](experiments/openclaw/) uses a separate set of requests.
- [Examples](../examples/): dependencies, source and expected outcomes for each integration.

## How it works

Read [the architecture and trust boundary](experiments/architecture.md) before writing a custom adapter. Two protocols, fixed before their studies ran, show how a matched study is set up: [Pi efficiency](experiments/protocol.md) and [Pi reliability](experiments/pi-reliability-protocol.md).

## Workbenches

The [ticket workbench](verification/) checks retries against PostgreSQL rows. See its [design](verification/design.md), [results](verification/results.md) and [operations guide](verification/operations.md). The deployment investigator at `/runs` has its own [historical baseline](CASE_BASELINE.md).

For code locations and tests, see [Contributing](../CONTRIBUTING.md).
