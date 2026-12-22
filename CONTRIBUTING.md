# Contributing to Agent Lab

Start with a case someone else can reproduce. If a calendar agent says “booked”
but the calendar is empty, show how to check the calendar: that gap between the
answer and the outcome is a good starting point for a regression test.

## Run the CLI from source

From the repository root on macOS or Linux, use Node.js 24 and pnpm 12.10.1.
If you don't have that pnpm version, substitute `npx pnpm@12.10.1` for `pnpm`.

```sh
pnpm install --frozen-lockfile
./bin/agent-lab demo
pnpm test tests/experiments/decision.test.ts tests/experiments/gate.test.ts
```

The demo replays a recorded fixture. Look for `Verified 2/2 → 1/2` and the lost
`return` case. Neither the demo nor these tests need a model, credentials, a
database or Docker.

The [CLI-only quickstart](README.md#try-the-cli) uses npm in `packages/cli`, so
a first run can skip the web app. If you change CLI build dependencies, update
both `pnpm-lock.yaml` and `packages/cli/package-lock.json`, because CI compares
the standalone executables from both builds byte for byte.

## Find the right code

| Change | Start here |
| --- | --- |
| Commands, flags and help | [CLI](packages/cli/src/) |
| Run records and JSON output | [Experiment schemas](packages/contracts/src/experiment.ts) |
| Trial execution, scoring and version decisions | [Runner](packages/runner/src/) |
| Offline HTML and version history | [Report renderer](packages/report/src/) |
| Bundled guides and examples | [Guide index](packages/cli/src/topics.json) and [package build](packages/cli/build.mjs) |

[Follow one case through the system](docs/experiments/architecture.md) to see
where the runner verifies outcomes. For behavior changes, add a focused case
in [the experiment tests](tests/experiments/) and run it with `pnpm test <path>`.

## Check your change

- Run `pnpm test tests/experiments` for the experiment suite, plus `pnpm typecheck`
  and `pnpm lint` for TypeScript changes. Guest execution uses `sandbox-exec` on
  macOS. On Linux, start Docker and run `docker pull node@sha256:a5f4366e834695d5f363b920c104953a535d3a9864d1bdf74566a0ebe01daee5` first.
- For packaging, guides or skills, run `pnpm test:cli`, which packs the CLI,
  installs it offline in a temporary project and tests the standalone
  executable. Keep the [Codex](.agents/skills/agent-lab/SKILL.md) and
  [Claude Code](.claude/skills/agent-lab/SKILL.md) skill files identical.
- For database, browser and adapter checks, follow the setup in the
  [verification workflow](.github/workflows/verification.yml).

To test a specific release archive, follow the [CLI release guide](docs/cli-release.md).
It covers the file list, dependency signatures, the Linux and macOS consumer
checks and the separate approval for public distribution. Report confidential
issues as the [security policy](SECURITY.md) describes.

## Share the result

Describe what changed, how to reproduce it and which checks you ran. For a
measured improvement, name the baseline, the one change, the cases and repeats,
and any regressions, and label fixture replays separately from live runs.

Use invented inputs in public issues and tests, and keep `.agent-lab/`, raw
logs, bundles, HTML reports, credentials and private evaluation data out of
submissions.
