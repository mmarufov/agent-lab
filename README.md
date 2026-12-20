# Agent Lab

A local CLI for testing changes to AI agents. Run two versions on the same tasks, verify what happened, and see exactly which cases improved or broke.

[Quickstart](#quickstart) · [Coding agents](#use-with-codex-or-claude-code) · [Examples](examples/) · [Docs](docs/) · [Contributing](CONTRIBUTING.md)

<a href="docs/experiments/openclaw/">
  <picture>
    <source media="(max-width: 640px)" srcset="docs/assets/calendar-small.svg">
    <img src="docs/assets/calendar.svg" alt="OpenClaw calendar comparison. Verified attempts rose from 32 of 48 to 46 of 48, with no lost successes and two remaining failures.">
  </picture>
</a>

In our [OpenClaw calendar experiment](docs/experiments/openclaw/), the model proposed the same moves in all 48 pairs. Adding an overlap check to the tool prevented **14 double bookings**. Agent Lab kept the fix as the new local baseline and flagged two remaining unauthorized writes.

## Quickstart

Replay the saved moves with **Node.js 24**. No install, model or account required.

```sh
git clone https://github.com/mmarufov/agent-lab.git
cd agent-lab
node docs/experiments/openclaw/replay.mjs
```

Expect **32 → 46 verified** across 24 requests run twice. [See why two attempts still failed](docs/experiments/openclaw/README.md#why-the-release-check-still-failed).

### Try the CLI

From the same checkout on macOS or Linux, build just the CLI with Node.js 24 and npm. This skips the web app, database and model setup.

```sh
npm ci --prefix packages/cli --ignore-scripts
npm run --prefix packages/cli build
lab="$PWD/packages/cli/dist/agent-lab.mjs"
node "$lab" demo --out demo.html
```

Open `demo.html` and select **return**. In this recorded example, a shorter input dropped a citation and broke a previously correct answer. The demo uses synthetic token counts and makes no model calls.

For a fresh run, [try the SQLite outbox](docs/experiments/effects.md) or [connect OpenClaw](docs/experiments/openclaw.md). In the guides, replace `agent-lab` with `node "$lab"`. The absolute path works across directories in this shell. You can also [install the local package](docs/experiments/cli.md).

## Use with Codex or Claude Code

In the same shell, install the CLI in a trusted project. Replace the example path.

```sh
cd /path/to/your/project && node "$lab" install
```

The installer adds [Codex](.agents/skills/agent-lab/SKILL.md) and [Claude Code](.claude/skills/agent-lab/SKILL.md) skills and saves a project copy at `.agent-lab/bin/agent-lab.mjs`. Try this prompt in a new session.

> Use Agent Lab to find one failing case. Test a small fix against the original on the same inputs. Show me every regression, the token and time costs, and the report. Leave my source untouched.

Start with [reviewed examples and expected outcomes](docs/experiments/cases.md). Without labels, Agent Lab can inspect a run but cannot score it.

## What happens to a change?

| Question | What Agent Lab checks |
| --- | --- |
| Did the task succeed? | A verifier checks each answer, citation or observed write against the expected outcome. |
| Is the change worth keeping? | `iterate` weighs verified gains against regressions, tokens and time. It can advance the local baseline, reject a change or hold it for more evidence. |
| Can it pass CI? | `gate` checks required conditions on every trial and can write JUnit results. A better version can still fail. |
| Can I get the original back? | `history` lists saved versions. `restore` writes a copy to a new path. Your application stays untouched. |

[Run your first comparison](docs/experiments/beta.md) · [Review the decision rules](docs/experiments/decisions.md) · [Inspect an offline report](docs/experiments/report.md)

## More experiments

- **[Aider](docs/experiments/aider.md)** — A context filter lost three correct edits. A follow-up on 12 different repositories cut total tokens by 75% and passed 24/24 edits.
- **[Pi](docs/experiments/pi-reliability.md)** — Five citation repairs produced one extra verified answer. The gain fell short of the target.
- **[Ticket workbench](docs/verification/)** — Drop a confirmation after a PostgreSQL commit and check whether a retry creates two tickets.

Run only trusted adapters and verifiers. Reports and evidence can include source code, inputs and outputs. [Review the trust boundary](docs/experiments/architecture.md#trust-boundary) before sharing them.

[![Verification](https://github.com/mmarufov/agent-lab/actions/workflows/verification.yml/badge.svg?branch=main)](https://github.com/mmarufov/agent-lab/actions/workflows/verification.yml)
