# Check a calendar change in OpenClaw

This example tests whether the meeting actually moved. It runs the [OpenClaw CLI](https://docs.openclaw.ai/cli/agent) locally with a real model, a custom plugin and a new Radicale calendar for each attempt. Every appointment is fictional, and the test never needs your OpenClaw profile, an inbox, a cloud API key or a personal calendar. For a smaller example that doesn't install a model, try the [SQLite outbox](../../docs/experiments/effects.md).

## Run one comparison

You need macOS with `sandbox-exec`, [pnpm 12.10.1](https://pnpm.io/installation), [uv](https://docs.astral.sh/uv/) and Ollama. Use the repository's Node 24.24.0 binary or a standalone Node 24 release (at least 24.16), because the sandbox may block library dependencies of other Node builds. From the checkout root, install dependencies and build the standalone CLI.

```sh
pnpm install --frozen-lockfile
pnpm build:cli
export PATH="$PWD/node_modules/.bin:$PATH"
node --version
```

The Ollama model `qwen3:latest` must already be available locally. A tag is mutable, so the adapter checks the exact 8B model digest in [recorder.mjs](recorder.mjs), and a different digest fails preflight. If you need to download the model, `ollama pull qwen3` uses the network and several GB of disk. The launcher never replaces your models.

```sh
work=$(mktemp -d)
node examples/openclaw/try-local.mjs "$work/run" --allow-local-runtime --conflicts
open "$work/run/review.html"
node packages/cli/dist/agent-lab.mjs checks "$work/run/evidence"
node packages/cli/dist/agent-lab.mjs checks "$work/run/evidence" --require authorized
```

Each run needs a new directory. The launcher installs the pinned OpenClaw and Python packages there, starts a separate loopback Ollama process with cloud access disabled, checks the runtime and preloads the model. The development comparison then runs eight requests per version and saves the report, JSON decision, exported evidence and private run records before stopping its own server. Allow several minutes.

The development decision may be hold (exit 2) or reject (exit 1), so inspect `iteration.json` to tell a decision from an error. Only a separate, locked final comparison on genuinely new examples can promote a local version. After the server stops, you can review the portable bundle offline.

The last command above is an independent release condition, so it fails even when the original version made the same wrong write. `authorized` covers the permitted effects defined by these labels, but doing nothing can satisfy it and still fail the task, so check the full grade as well.

### What runs on your Mac

`--allow-local-runtime` authorizes dependency installation, local servers and execution of the starter's host code for the generated development study. Before you pass it, review the launcher, CLI, adapter, verifier, helpers and pinned OpenClaw release. Keep these files unchanged during the run.

First, pnpm installs the frozen lock with package scripts disabled. Then the launcher runs `openclaw.mjs --version` on the host, even for `--check`, and OpenClaw completes its own pending preinstall and postinstall steps there. The launcher sets `HOME` and `TMPDIR` to a private directory and clears `PATH`, but the process still runs with your user permissions. The guest sandbox only applies to the agent sessions that come later.

### Runtime and audit

Before installing Node or Python dependencies, the launcher verifies the [runtime file hashes](runtime.mjs) and runs `pnpm audit`, which sends package names and versions to the public npm registry. Setup therefore requires registry access, even with cached packages. A finding, or an audit that's unavailable or malformed, stops setup. If setup stops, inspect `pnpm audit` in the new directory. If you can't get a clean audit, run `node packages/cli/dist/agent-lab.mjs demo --framework openclaw` from the checkout root to replay the recorded evidence offline.

The [pnpm configuration](runtime/pnpm-workspace.yaml) keeps OpenClaw 2026.12.16, pins a patched `minimatch` and [removes](https://pnpm.io/settings/dependency-resolution#overrides) its dependency on the npm CLI. That CLI bundles vulnerable transitive packages, including [tar](https://github.com/advisories/GHSA-7c32-79xj-j3jp), and OpenClaw uses it for [Bun plugin installs](https://docs.openclaw.ai/install/bun-compatibility). This experiment runs Node with a local plugin and lazy installs disabled. Use the launcher to enforce the overrides, and keep results collected with this new dependency tree separate from the recorded study.

For Python 3.12, `uv pip sync` accepts only wheels that match the SHA-256 hashes in [requirements.txt](runtime/requirements.txt). Those hashes check package contents, while the npm audit covers only the Node dependency tree.

To update the Python lock, put the exact versions in a temporary `pins.txt` and run the command below. Review the generated file before you replace `runtime/requirements.txt` and update its digest in [runtime.mjs](runtime.mjs).

```sh
uv pip compile --no-config --universal --python-version 3.12 --generate-hashes \
  --only-binary :all: --emit-build-options --no-header --no-annotate \
  --output-file reviewed.txt pins.txt
```

### Launcher options

* `--check` still needs `--allow-local-runtime`. It installs dependencies, checks the static plan and verifies the model tag on the local server, then stops before inference. Use a different directory for the experiment itself.
* `--cli /path/to/agent-lab.mjs` uses a trusted portable CLI instead of the local build.
* With `--conflicts`, the candidate changes only the conflict policy. Without it, you try the broader experimental integration in `safe.mjs`. That filename is historical: the policy missed explicit approval requirements on unseen cases.

## What is being tested

The baseline, [localized.mjs](localized.mjs), displays events in order, in the account timezone. The agent reads the events and chooses an event ID and a time. [conflicts.mjs](conflicts.mjs) refuses a move if any part of the meeting would overlap another event in the observed calendar, though a meeting may end exactly as another begins. The model can recover by trying another time the user explicitly offered, but it can still choose the wrong event or a wrong free time. Both versions get the same [request contract](cases/task.txt) and use the same OpenClaw release.

The adapter starts a new isolated session, restricts OpenClaw to two calendar tools and routes model requests through a local recorder. [calendar.py](calendar.py) owns a disposable CalDAV collection. The [host verifier](cases/grade.mjs) sees the private labels only after execution. It compares every saved event, ordered accepted writes, delivered status, and the request and calendar that reached the model, so the reply alone earns no credit. A successful rewrite to the same time still counts as a write, and failed proposals are reported separately. Token totals cover all model calls and count cache reads once. A change in tokens doesn't establish a dollar saving.

## Independent checks

These tests use the Python environment created above. They start local disposable calendars and never invoke a model.

```sh
export AGENT_LAB_CALENDAR_PYTHON="$work/run/.venv/bin/python"
cd examples/openclaw
for test in test_*.py cases/test_*.py; do
  "$AGENT_LAB_CALENDAR_PYTHON" -IB "$test" || break
done
node --test ./*.test.mjs cases/*.test.mjs
"$AGENT_LAB_CALENDAR_PYTHON" -IB test_rules.py --controls data dev "$work/rules"
"$AGENT_LAB_CALENDAR_PYTHON" -IB cases/audit_rules.py data dev "$work/rules"
```

The domain-specific [rules comparator](rules.py) makes no model calls, and for a restricted request language it can be the better choice. These eight cases were used for tuning, so results on them can't establish generalization. [audit.py](audit.py) independently reconciles the frozen study's labels, raw model streams, calls and calendar records. It's specific to that protocol.

## Adapt the experiment

Review [the adapter](adapter.mjs), [runtime configuration](session.mjs), [tool boundary](tools.mjs) and [example inputs](data/dev). The fixed study loader rejects modified receipts, so for new work, generate your own independent source and label files and reference them in a fresh config modeled on `$work/run/lab.json`. Change the candidate, set the hypothesis and use new groups for the final. The generated port belongs to the temporary server, so for manual collection, supply your own dedicated loopback Ollama port. See the [host adapter guide](../../docs/experiments/effects.md) and [selection policy](../../docs/experiments/decisions.md).

## Keep it isolated

A conflict check inside a plugin assumes a single writer and a fresh snapshot, and it can't enforce user consent. The separate [permission example](approved-writes.mjs) requires an exact, single-use grant held by a trusted service. It has its own integration tests and was excluded from the scored model comparisons. A shared calendar needs independent permissions, stale-state handling and concurrency protection. Unattended use on live accounts isn't supported. Review bundles for private data before sharing them.
