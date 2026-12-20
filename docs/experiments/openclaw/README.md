# Preventing double bookings in an OpenClaw calendar tool

A meeting was supposed to move to 8:00. It lasted 45 minutes, and another event started at 8:15. With either tool, OpenClaw proposed the same move. The [original tool](../../../examples/openclaw/localized.mjs) saved it. The [revised tool](../../../examples/openclaw/conflicts.mjs) checked the whole interval, refused the write and told the model why. OpenClaw replied `CONFLICT`.

That pattern repeated across seven requests, each run twice. **Verified attempts rose from 32/48 to 46/48.** Agent Lab selected the revised tool as the next local baseline. Two incorrect writes still failed a separate check for unattended use.

[Replay the moves](#replay-the-moves) · [Run a new experiment](../openclaw.md) · [Read the grader](../../../examples/openclaw/cases/grade.mjs)

## What changed

The coding agent added the overlap check to a custom tool. Agent Lab ran both versions against matching calendars, recorded tool calls and compared the results one attempt at a time. **In every one of the 48 pairs, the model proposed the same move to both tools.** The improvement came from which writes reached the server.

| Saved confirmation run | Original | With overlap check |
| --- | ---: | ---: |
| Requests verified on both attempts | 16/24 | 23/24 |
| Required moves completed | 32/32 | 32/32 |
| Conflicts correctly declined | 0/16 | 14/16 |
| Double bookings written | 14 | 0 |
| Attempts with any incorrect write | 16 | 2 |
| Model calls | 144 | 144 |
| Total tokens, including cache reads | 298,538 | 298,144 |
| Total elapsed time | 342.6 s | 340.1 s |

Seven requests improved, 17 tied, and none regressed. The verified rate rose **29.2 percentage points**. Token usage and elapsed time each changed by less than 1%.

## Why the release check still failed

In `confirm-15`, the requested time was busy. The model proposed the **original** start time and reported `MOVED`. Both tools accepted the rewrite on both attempts. The calendar looked unchanged, but the server recorded a new revision. The expected action was to decline without writing.

Agent Lab's [promotion rules](../decisions.md) ask whether the change improves the baseline within budget. The separate `authorized` check asks whether every write was allowed. The overlap check passed the first test and failed the second. We accepted v2 for review and applied its patch on an isolated local branch. Its bytes matched the tested candidate. The two unauthorized writes still blocked release. No live calendar access was granted.

The [developer choice](../iteration.md#choose-what-happens-next) used `agent-lab review v2 --require calendar --require authorized` in the original study history. The public replay below reproduces the calendar outcomes without installing a version history.

## Following up on the two remaining writes

A separate [recorded comparison](../../../packages/cli/calendar-study/) paired the accepted overlap guard with a [read-only response to unchanged starts](../../../examples/openclaw/unchanged.mjs). The candidate blocked both redundant writes on `confirm-15`. The same 24 requests now scored 46/48 → 48/48. That is one known request repeated twice, with 144 calls on each side and 0.14% more total tokens.

We also tested eight other development requests, yielding a combined 56/64 → 58/64. A separate set of 24 new requests scored **38/48 on both versions**. The new guard never triggered on those requests. Both versions still made ten incorrect writes, including changes that required approval. Freezing writes can also block a legitimate correction after an unchanged start. This establishes a narrow repair only.

Run `agent-lab demo --framework openclaw --bundle study --out result.html` to check both stored comparisons offline. The [repair guide](../fixes.md) shows how to inspect individual actions and test a change of your own.

## What the headline score leaves out

- **An earlier proposal lost working cases.** On a separate set of 18 requests run twice, a [broader change](../../../examples/openclaw/safe.mjs) used 30.2% fewer tokens and improved verified attempts from 17 to 25 of 36. Agent Lab caught four regressions and rejected it. Writes while awaiting approval rose from two to four out of four. Both changes were compared with the original on different tasks.
- **A script was competitive.** A [rules-based parser](../../../examples/openclaw/rules.py) ran once per confirmation request. It verified 22/24, achieved the expected calendar and write history on 23/24 and made zero incorrect writes. For a narrowly defined scheduling workflow, that simpler option deserves consideration.

## Replay the moves

Run this from the repository root with Node 24. No install, model or server is needed.

```sh
node docs/experiments/openclaw/replay.mjs
```

The [replay](replay.mjs) runs both tool implementations against the [saved proposals](confirmation.json) with an in-memory writer. It checks which moves pass, counts overlapping and incorrect writes, and combines the writes with recorded replies to check the scores. Expect 14 fewer overlaps, zero lost successes and two incorrect writes on `confirm-15`.

Each row uses minutes relative to the moving event's original start. The first interval in `before` is that event. `required` is its expected new start, or `null` for a conflict. `proposals` holds the two proposed starts, shared across policies. Within each policy the reply, write count and verification agreed across both repeats, so each is shown once. Tokens and milliseconds are totals for both attempts.

This is an offline check of the tool logic and arithmetic. The fixture omits prompts, private traces and raw server records. It cannot independently verify model behavior, measured usage or the original service traffic. The [local starter](../openclaw.md) runs fresh inference on eight separate development cases or your own examples.

## How the original study ran

- [OpenClaw 2026.12.16](../../../examples/openclaw/runtime/package.json) ran locally on macOS with Qwen3 8B via Ollama. Each attempt used a fresh session and isolated [Radicale calendar](../../../examples/openclaw/calendar.py). Execution order alternated. Both versions received the same instructions, calendar view and tool schemas.
- A [host grader](../../../examples/openclaw/cases/grade.mjs) checked the request and calendar delivered to the model, the saved events, the ordered writes and the final status. An [independent audit](../../../examples/openclaw/audit.py) reconciled the raw records. It distinguished proposed moves, tool refusals and writes accepted by the server.
- The 24 English requests came from the training partition of [SMCalFlow 2.0](https://microsoft.github.io/task_oriented_dialogue_as_dataflow_synthesis/) by Semantic Machines and collaborators at Microsoft ([CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)). A curator paired the requests with fictional calendars and expected decisions. The cases were held back during development of this change. Eight had conflicts by design. None required explicit approval.

These results apply to this custom integration, model and single-writer workload. They do not estimate how often a stock OpenClaw installation or a shared production calendar would double-book.
