# Agent Lab

Find out whether a change actually made your AI agent better.

Agent Lab is a local CLI that runs the old and new versions of an agent on the same tasks, checks what each one did, and tells you what improved, what broke and what it cost. It's built for a coding agent like Codex or Claude Code to drive, with you making the final call.

[![Verification](https://github.com/mmarufov/agent-lab/actions/workflows/verification.yml/badge.svg?branch=main)](https://github.com/mmarufov/agent-lab/actions/workflows/verification.yml)

<a href="docs/experiments/openclaw/">
  <picture>
    <source media="(max-width: 640px)" srcset="docs/assets/calendar-small.svg">
    <img src="docs/assets/calendar.svg" alt="OpenClaw calendar comparison. Verified attempts rose from 32 of 48 to 46 of 48, with no lost successes and two remaining failures.">
  </picture>
</a>

## Highlights

- **Paired comparisons.** Both versions run the same inputs and settings, and results are compared trial by trial, so a change that helps on average but breaks a working case still gets caught.
- **Checks outcomes, not claims.** Verifiers check answers, citations, tool calls and database or calendar writes. A reply that says "done" after a bad write still fails.
- **Separate "keep it" and "ship it" decisions.** `iterate` keeps, rejects or holds a change. `gate` is a stricter release check that a better version can still fail.
- **Made for coding agents.** The Codex and Claude Code skills have the agent ask before it spends money or installs anything, and stop after an improvement so you decide what's next.
- **Local.** The CLI runs on your machine against your own model or provider, and reports are offline HTML files.

## Quickstart

You need Node.js 24 and npm.

```sh
git clone https://github.com/mmarufov/agent-lab.git
cd agent-lab
npm run demo
```

The demo replays recorded model calls, so you don't need an account, API key, model or database. The first run downloads the CLI build tools, then prints the path of an HTML report.

## What the demo shows

A Vercel AI SDK `ToolLoopAgent` reads a fictional CI dashboard and either clears a merge or names the first required check that blocks it. Two changes were tested, and each one only changed what the tool returned to the model.

| Change | Exact answers | Total tokens | Lost passes |
| --- | ---: | ---: | ---: |
| Send six fields per check instead of the full record | 12/16 → 12/16 | 22,520 → 10,890 (−51.6%) | 0 |
| Also hide optional and superseded runs | 11/24 → 22/24 | 16,195 → 15,294 (−5.6%) | 0 |

The first change cut tokens by more than half without changing the score, but the per-trial report showed both versions blocking every PR that should have been cleared. The second change fixed that: on a fresh set it made the right clear-or-block call all 24 times. Its two failures on `pr-526` cite a failed run instead of the earlier queued one.

Each row used its own cases, so compare within a row. Both studies ran Qwen3 8B locally with two trials per request. The [example](examples/vercel-ai/) has the source, the cases and an independent verifier.

## Try the CLI

From the same checkout:

```sh
lab="$PWD/packages/cli/dist/agent-lab.mjs"
node "$lab" demo --framework vercel-ai --bundle study
node "$lab" usage study/efficiency/validation
node "$lab" gate study/reliability/validation --release --require tool:checks --require answer
```

`demo` exports the evidence, `usage` shows where the tokens went and `gate` runs the release check. The last command exits 1, which is expected: the second change became the new local baseline with 11 fixes and no lost passes, but the release check requires every citation to be right and two aren't.

Next, try [fixing duplicate SQLite writes](docs/experiments/repair-tutorial.md) or [connecting your own agent](docs/experiments/setup.md). The guides call the binary `agent-lab`. From a checkout, use `node "$lab"` instead, which works from any directory in the same shell. You can also [install it as a local package](docs/experiments/cli.md).

## Use it with a coding agent

Install the skills into a project you trust, previewing the changes first:

```sh
cd /path/to/your/project
node "$lab" install --preview
node "$lab" install
```

This adds a [Codex skill](.agents/skills/agent-lab/SKILL.md), a [Claude Code skill](.claude/skills/agent-lab/SKILL.md) and a copy of the CLI at `.agent-lab/bin/agent-lab.mjs`. Start a new session and try:

> Use Agent Lab to find one failing case. Test a small fix against the original on the same inputs. Show me every regression, the token and time costs, and the report. Ask me before preparing a patch or running another experiment.

Agent Lab can't score a run without expected outcomes, so start with the [cases guide](docs/experiments/cases.md). When a change beats the baseline, `agent-lab review v2` in the study that saved it lets you [prepare the tested patch, continue from v2 with a new budget or go back to v1](docs/experiments/iteration.md#choose-what-happens-next).

`node "$lab" uninstall` previews moving the installed files to a backup, and `uninstall --apply DIGEST` does it. Edited skills and experiment history stay in place.

## Commands

| Command | Question it answers |
| --- | --- |
| `iterate` | Is the change worth keeping, given verified gains, regressions, tokens and time? |
| `gate` | Does every trial meet the required conditions? Can write JUnit output. |
| `triage` | Which failures repeat, and which trial shows each one, including bad writes behind a correct-looking reply? |
| [`verify-fix`](docs/experiments/fixes.md) | Did a fix for one failure work without losing passes, and what would a fresh validation run cost? |
| `usage` | Where did the tokens go, across first and follow-up calls, failures and retries? |
| `history`, `restore` | Which versions are saved? Restore one to a new path without touching your application. |
| `doctor` | What would a project run? Reads its files without executing its code. |

The [CLI reference](docs/experiments/cli.md) covers every command. See also the [decision rules](docs/experiments/decisions.md), [reports](docs/experiments/report.md) and [your first comparison](docs/experiments/beta.md).

## Experiments

- [OpenClaw calendar](docs/experiments/openclaw/): an overlap check in the calendar tool prevented 14 double bookings across 48 paired attempts without breaking a move that used to work. Agent Lab kept it and still flagged the two unauthorized writes that remained. Replay it with `node docs/experiments/openclaw/replay.mjs`.
- [Aider](docs/experiments/aider.md): a context filter lost three correct edits. A follow-up on 12 different repositories cut total tokens by 75% and passed 24/24 edits.
- [Pi](docs/experiments/pi-reliability.md): five citation fixes produced one extra verified answer, short of the target.
- [Ticket workbench](docs/verification/): drops the confirmation after a PostgreSQL commit to check whether a retry creates a duplicate ticket.

## When not to use it

- **The right answer follows from a fixed rule.** Write the rule. In the CI demo, a simple deterministic rule gets all 27 hand-written cases right when it's given the structured data, and in the OpenClaw study a rules-based parser was competitive too.
- **You can't write down expected outcomes.** Agent Lab needs them to score anything.
- **You need production-scale evidence.** The studies here are small and use local models. They show how the method works, not how often your agent fails in production.
- **You need something stable.** Agent Lab is an early beta.

## Before you run it on your own project

- **Know what will execute.** `agent-lab doctor --config lab.json` reads a project without running its code. [Custom adapters and verifiers](docs/experiments/trust.md) need your approval and run with your user permissions.
- **Cap the cost.** `--max-attempts` limits the whole run. `--max-tokens` is checked between provider attempts, so one request can still go over it. For paid models, set a spending limit with your provider. Agent Lab doesn't come with API keys.
- **Keep evidence private.** Reports can include source code, labels and model output. `agent-lab share BUNDLE` creates a local summary with aggregate counts only, and `agent-lab clean-logs RUN_ID` previews which raw logs you can delete. See the [privacy guide](docs/experiments/privacy.md).

Build the CLI from this repository or use a verified package you received directly. See the [release checklist](docs/cli-release.md) and the [security policy](SECURITY.md).

## Documentation

[Docs index](docs/) · [Examples](examples/) · [Connect your agent](docs/experiments/setup.md) · [Write cases](docs/experiments/cases.md) · [CLI reference](docs/experiments/cli.md) · [Contributing](CONTRIBUTING.md)

## License

Agent Lab's own code is [MIT](LICENSE). Bundled software and study data keep their [own licenses](THIRD_PARTY_NOTICES.md), including CC BY-SA 4.0 for the adapted SMCalFlow data.
