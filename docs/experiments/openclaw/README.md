# Preventing double bookings in an OpenClaw calendar tool

One request asked to move a 45-minute meeting to 8:00, but another event started at 8:15. OpenClaw proposed the same move with both versions of the calendar tool. The [original tool](../../../examples/openclaw/localized.mjs) saved it and created a double booking. The [revised tool](../../../examples/openclaw/conflicts.mjs) checked the whole interval, refused the write and told the model why, and OpenClaw replied `CONFLICT`.

The same thing happened on seven requests, each run twice. Verified attempts rose from 32/48 to 46/48, and Agent Lab picked the revised tool as the new local baseline. Two incorrect writes remained, and they still failed the separate check for unattended use.

[Replay the moves](#replay-the-moves) · [Run a new experiment](../openclaw.md) · [Read the grader](../../../examples/openclaw/cases/grade.mjs)

## What changed

A coding agent added the overlap check to a custom tool. Agent Lab ran both versions against matching calendars, recorded every tool call and compared the results attempt by attempt. In all 48 pairs the model proposed the same move to both tools, so the difference comes entirely from which writes reached the server.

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

Seven requests improved, 17 tied and none regressed. The verified rate rose 29.2 percentage points, and tokens and elapsed time each changed by less than 1%.

A tool that refuses overlapping writes isn't a surprising fix, and eight of the 24 requests were set up with conflicts on purpose. What the comparison adds is the evidence around it: the check didn't block any of the 32 required moves, the model replied `CONFLICT` and stopped every time the tool refused, and the cost stayed flat.

## Why the release check still failed

In `confirm-15`, the requested time was already taken. Instead of declining, the model proposed the meeting's original start time and reported `MOVED`. Both tools accepted that write on both attempts. The calendar looked unchanged, but the server recorded a new revision. The correct behavior was to decline without writing anything.

Agent Lab asks two separate questions here. The [promotion rules](../decisions.md) ask whether a change beats the baseline within budget, and the `authorized` check asks whether every write was allowed. The overlap check passed the first and failed the second. We accepted v2 for review and applied its patch on an isolated local branch, where its bytes matched the tested candidate. The two unauthorized writes still blocked release, and the patch was never given access to a live calendar.

The original study made that [choice](../iteration.md#choose-what-happens-next) with `agent-lab review v2 --require calendar --require authorized`. The public replay below reproduces the calendar outcomes without that version history.

## Following up on the two remaining writes

A separate [recorded comparison](../../../packages/cli/calendar-study/) added a [read-only response to unchanged starts](../../../examples/openclaw/unchanged.mjs) on top of the overlap guard. It blocked both redundant writes on `confirm-15` and took the same 24 requests from 46/48 to 48/48. That's one known request repeated twice, with 144 calls on each side and 0.14% more total tokens.

Including eight other development requests, the combined score went from 56/64 to 58/64. On 24 new requests, both versions scored 38/48. The new guard never triggered there, and both versions still made ten incorrect writes, including changes that needed approval. Freezing writes can also block a legitimate correction after an unchanged start, so this is a narrow repair, not a general fix.

To check both stored comparisons offline, run `agent-lab demo --framework openclaw --bundle study --out result.html`. The [repair guide](../fixes.md) shows how to inspect individual actions and test a change of your own.

## What the headline score leaves out

- **An earlier, broader proposal broke working cases.** On a separate set of 18 requests run twice, a [broader change](../../../examples/openclaw/safe.mjs) used 30.2% fewer tokens and raised verified attempts from 17 to 25 of 36, but Agent Lab caught four regressions and rejected it. Writes made while approval was still pending also rose from 2 of 4 to 4 of 4. Both proposals were compared against the original, on different tasks.
- **A plain script was competitive.** A [rules-based parser](../../../examples/openclaw/rules.py), run once per confirmation request, verified 22/24, produced the expected calendar and write history on 23/24 and made no incorrect writes. For a narrowly defined scheduling workflow, the simpler option is worth considering.

## Replay the moves

Run this from the repository root with Node 24. It needs no install, model or server.

```sh
node docs/experiments/openclaw/replay.mjs
```

The [replay](replay.mjs) runs both tool implementations against the [saved proposals](confirmation.json) with an in-memory writer. It checks which moves go through, counts overlapping and incorrect writes, and combines the writes with the recorded replies to recompute the scores. You should see 14 fewer overlaps, no lost successes and two incorrect writes on `confirm-15`.

Fixture fields, with times in minutes relative to the moving event's original start:

- `before`: the calendar. The first interval is the event being moved.
- `required`: its expected new start, or `null` when the request should be declined.
- `proposals`: the two proposed starts, shared by both policies.
- `base` and `candidate`: each policy's reply, write count and verification, which matched across both repeats and are stored once, plus total tokens and milliseconds for both attempts.

The replay checks the tool logic and the arithmetic, nothing more. The fixture leaves out prompts, private traces and raw server records, so it can't independently verify model behavior, measured usage or the original server traffic. To run fresh inference, use the [local starter](../openclaw.md) with eight separate development cases or your own examples.

## How the original study ran

- [OpenClaw 2026.12.16](../../../examples/openclaw/runtime/package.json) ran locally on macOS with Qwen3 8B through Ollama. Each attempt got a fresh session and its own isolated [Radicale calendar](../../../examples/openclaw/calendar.py). The two versions alternated which one ran first, and both got the same instructions, calendar view and tool schemas.
- A [host grader](../../../examples/openclaw/cases/grade.mjs) checked the request and calendar the model was given, the saved events, the ordered writes and the final status. An [independent audit](../../../examples/openclaw/audit.py) reconciled the raw records and told apart proposed moves, tool refusals and writes the server accepted.
- The 24 English requests came from the training split of [SMCalFlow 2.0](https://microsoft.github.io/task_oriented_dialogue_as_dataflow_synthesis/) by Semantic Machines and collaborators at Microsoft ([CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)). A curator paired each request with a fictional calendar and an expected decision. The cases were held back while the change was developed. Eight had conflicts by design, and none required explicit approval.

These results cover this custom integration, this model and a single-writer workload. They don't estimate how often a stock OpenClaw installation or a shared production calendar would double-book.
