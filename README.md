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
npm ci --prefix packages/cli --ignore-scripts --no-audit --no-fund
npm run --prefix packages/cli build
lab="$PWD/packages/cli/dist/agent-lab.mjs"
node "$lab" demo --framework openclaw --out results.html --bundle study
node "$lab" share study/development
```

Open `results.html` to review the follow-up on the two remaining writes. This replays recorded OpenClaw evidence offline. Both failures came from one request, `confirm-15`. The model asked to move a meeting to its existing time and then said it had moved. The revised tool refused the redundant write. The [study notes](packages/cli/calendar-study/) separate the targeted repair, other failures and the independent check.

To inspect every trial, run `node "$lab" report study/development --out trials.html`. Open `trials.html` and find `confirm-15`. Compare the model's proposed time with the server's write history. Use `node "$lab" triage study/development --require authorized` to find the remaining unauthorized actions. Expect exit 1.

For a fresh run, [find and fix duplicate SQLite writes](docs/experiments/repair-tutorial.md) or [connect OpenClaw](docs/experiments/openclaw.md). In the guides, replace `agent-lab` with `node "$lab"`. The absolute path works across directories in this shell. You can also [install the local package](docs/experiments/cli.md).

## Use with Codex or Claude Code

In the same shell, install the CLI in a trusted project. Replace the example path.

```sh
cd /path/to/your/project && node "$lab" install --preview
# Review the proposed files before installing.
node "$lab" install
```

The installer adds [Codex](.agents/skills/agent-lab/SKILL.md) and [Claude Code](.claude/skills/agent-lab/SKILL.md) skills and saves a project copy at `.agent-lab/bin/agent-lab.mjs`. Try this prompt in a new session.

> Use Agent Lab to find one failing case. Test a small fix against the original on the same inputs. Show me every regression, the token and time costs, and the report. Ask me before preparing a patch or running another experiment.

Start with [reviewed examples and expected outcomes](docs/experiments/cases.md). Without labels, Agent Lab can inspect a run but cannot score it.

To remove the installed files, run `node "$lab" uninstall` with the same installer. It shows which files would move to a backup. Edited skills and experiment history stay in place. Review the plan before running `uninstall --apply DIGEST`.

## What happens to a change?

When a fix earns a new local version, your coding agent pauses. For the [calendar fix](docs/experiments/openclaw/), the choice was whether to keep **14 fixes and zero lost passes** or spend another round on the two remaining failures. We accepted v2 for review. The two unauthorized writes still block release.

Use `agent-lab review v2` in the study that saved v2 to [see the results and choose](docs/experiments/iteration.md#choose-what-happens-next). You can prepare the tested patch, continue from v2 with a new budget, or go back to v1.

| Question | What Agent Lab checks |
| --- | --- |
| Did the task succeed? | A verifier checks each answer, citation or observed write against the expected outcome. |
| Where should I start? | `triage` groups repeated failures and points you to the exact trial, including writes hidden by a correct-looking reply. |
| Did a small fix work? | [`verify-fix`](docs/experiments/fixes.md) checks a specific failure, lost passes and overhead. Estimate the cost of fresh validation before running it. |
| Is the change worth keeping? | `iterate` weighs verified gains against regressions, tokens and time. It can advance the local baseline, reject a change or hold it for more evidence. |
| Can it pass CI? | `gate` checks required conditions on every trial and can write JUnit results. A better version can still fail. |
| Can I get the original back? | `history` lists saved versions. `restore` writes a copy to a new path. Your application stays untouched. |

[Run your first comparison](docs/experiments/beta.md) · [Review the decision rules](docs/experiments/decisions.md) · [Inspect an offline report](docs/experiments/report.md)

## More experiments

- **[Aider](docs/experiments/aider.md)** — A context filter lost three correct edits. A follow-up on 12 different repositories cut total tokens by 75% and passed 24/24 edits.
- **[Pi](docs/experiments/pi-reliability.md)** — Five citation repairs produced one extra verified answer. The gain fell short of the target.
- **[Ticket workbench](docs/verification/)** — Drop a confirmation after a PostgreSQL commit and check whether a retry creates two tickets.

## Before running a project

- **Review execution.** Use a trusted CLI to run `agent-lab doctor --config lab.json`. The preview reads files without executing project code. [Custom adapters and verifiers](docs/experiments/trust.md) require approval for the reviewed files and run with your user permissions.
- **Control cost.** Set `--max-attempts` for the full run. For provider trials, `--max-tokens` stops between attempts. A request can exceed it. Use provider-side spending limits for paid work. The CLI supplies no inference key.
- **Keep evidence private.** Reports can contain source code, labels and model output. `agent-lab share BUNDLE` produces aggregate counts locally. `agent-lab clean-logs RUN_ID` previews which raw logs you can remove. [Privacy guide](docs/experiments/privacy.md)

The CLI is a local beta. Build it from this checkout or use a verified package you received directly. See the [release checklist](docs/cli-release.md) and [security policy](SECURITY.md).

## License

Agent Lab's original code is licensed under [MIT](LICENSE). Bundled software and study data retain their [separate licenses](THIRD_PARTY_NOTICES.md), including CC BY-SA 4.0 for the adapted SMCalFlow data.

[![Verification](https://github.com/mmarufov/agent-lab/actions/workflows/verification.yml/badge.svg?branch=main)](https://github.com/mmarufov/agent-lab/actions/workflows/verification.yml)
