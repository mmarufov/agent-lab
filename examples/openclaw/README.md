# Check a calendar change in OpenClaw

Test whether the meeting actually moved. This example runs the [OpenClaw CLI](https://docs.openclaw.ai/cli/agent) locally with a real model, a custom plugin and a new Radicale calendar per attempt. It uses only fictional appointments. The test never needs your OpenClaw profile, an inbox, a cloud API key or a personal calendar. For a smaller example with no model installation, try the [SQLite outbox](../../docs/experiments/effects.md).

## Run one comparison

Use macOS with `sandbox-exec`, [pnpm 12.10.1](https://pnpm.io/installation), [uv](https://docs.astral.sh/uv/) and Ollama. Use the repository's Node 24.24.0 binary, or a standalone Node 24 release at least 24.16. The sandbox may block library dependencies of other Node builds. Install dependencies and build the standalone CLI from the checkout root.

```sh
pnpm install --frozen-lockfile
pnpm build:cli
export PATH="$PWD/node_modules/.bin:$PATH"
node --version
```

Have the Ollama model `qwen3:latest` available locally beforehand. The adapter checks the exact 8B model digest in [recorder.mjs](recorder.mjs). A tag is mutable. If you need to download the model, `ollama pull qwen3` uses the network and several GB of disk, and a different digest will fail preflight. The launcher does not replace your models.

```sh
work=$(mktemp -d)
node examples/openclaw/try-local.mjs "$work/run" --allow-local-runtime --conflicts
open "$work/run/review.html"
node packages/cli/dist/agent-lab.mjs checks "$work/run/evidence"
node packages/cli/dist/agent-lab.mjs checks "$work/run/evidence" --require authorized
```

Each run needs a **new** directory. The launcher installs pinned OpenClaw and Python packages there, starts a separate loopback Ollama process with cloud access disabled, checks the runtime and preloads the model. The development comparison runs eight requests per version. It saves the report, JSON decision, exported evidence and private run records before stopping its own server. Allow several minutes.

### Runtime and audit

Even with cached packages, setup requires registry access. The launcher verifies the [runtime file hashes](runtime.mjs) and runs `pnpm audit` before installing Node or Python dependencies. The public npm registry receives package names and versions. A finding or an unavailable or malformed audit stops setup. Inspect `pnpm audit` in the new directory. If you cannot obtain a clean audit, use `node packages/cli/dist/agent-lab.mjs demo --framework openclaw` from the checkout root to replay the recorded evidence offline.

The [pnpm configuration](runtime/pnpm-workspace.yaml) keeps OpenClaw 2026.12.16, pins a patched `minimatch` and [removes](https://pnpm.io/settings/dependency-resolution#overrides) its dependency on the npm CLI. That CLI bundles vulnerable transitive packages, including [tar](https://github.com/advisories/GHSA-7c32-79xj-j3jp). OpenClaw uses it for [Bun plugin installs](https://docs.openclaw.ai/install/bun-compatibility). This experiment runs Node with a local plugin and lazy installs disabled. Use the launcher to enforce the overrides. Keep the recorded study separate from results collected with this new dependency tree.

**What runs on your Mac.** pnpm installs the frozen lock with package scripts disabled. Then the launcher runs `openclaw.mjs --version` on the host, even for `--check`. OpenClaw completes its own pending preinstall and postinstall steps there. The launcher sets `HOME` and `TMPDIR` to a private directory and clears `PATH`. The process still runs with your user permissions. Review the starter, CLI and pinned OpenClaw release before granting `--allow-local-runtime`. The guest sandbox applies to the later agent sessions.

For Python 3.12, `uv pip sync` accepts only wheels matching the SHA-256 hashes in [requirements.txt](runtime/requirements.txt). The hashes check package contents. The npm audit covers only the Node dependency tree.

To update the Python lock, put the exact versions in a temporary `pins.txt` and run the following command. Review the generated file before replacing `runtime/requirements.txt` and updating its digest in [runtime.mjs](runtime.mjs).

```sh
uv pip compile --no-config --universal --python-version 3.12 --generate-hashes \
  --only-binary :all: --emit-build-options --no-header --no-annotate \
  --output-file reviewed.txt pins.txt
```

### Launcher options

* Review the launcher, CLI, adapter, verifier and helpers before using `--allow-local-runtime`. It authorizes dependency installation, local servers and execution of the starter's host code for the generated development study. Keep these files unchanged during the run.
* `--check` still needs `--allow-local-runtime`. It installs dependencies, checks the static plan and verifies the model tag on the local server. It stops before inference. Use a different directory for the experiment.
* `--cli /path/to/agent-lab.mjs` uses a trusted portable CLI instead of the local build.
* With `--conflicts`, only the conflict policy changes. Without it, try the broader experimental integration. The filename `safe.mjs` is historical. It **missed explicit approval requirements** on unseen cases.
* The development decision may be **hold** (exit 2) or **reject** (exit 1). Inspect `iteration.json` to distinguish a decision from an error. Only a separate, locked final comparison on genuinely new examples can promote a local version. A portable bundle can be reviewed offline after the server stops.
* The last command in the example is an independent release condition. It fails even when the original also committed a wrong write. `authorized` covers the permitted effects defined by these labels. Check the full grade as well. Doing nothing can satisfy an authorization condition and still fail the task.

## What is being tested

[localized.mjs](localized.mjs) displays events in order, in the account timezone. Both sides get the same [request contract](cases/task.txt) and use the same OpenClaw release. The agent reads events and chooses an event ID and a time. [conflicts.mjs](conflicts.mjs) refuses a move if any part of the meeting would overlap another event in the observed calendar. A meeting ending as another begins is allowed. The model can recover by trying another time explicitly offered by the user. It can still choose the wrong event or a wrong free time.

The adapter starts a new isolated session, restricts OpenClaw to two calendar tools and routes model requests through a local recorder. [calendar.py](calendar.py) owns a disposable CalDAV collection. The [host verifier](cases/grade.mjs) sees private labels after execution. It compares every saved event, ordered accepted writes, delivered status, and the request and calendar that reached the model. The caller's reply alone earns no credit. A successful rewrite of the same time still counts as a write. Failed proposals are visible separately. Measure total tokens across all model calls, including cache reads once. Token changes do not establish a dollar saving.

## Independent checks

Use the Python environment created above. These tests start local disposable calendars. They do not invoke a model.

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

The domain-specific [rules comparator](rules.py) uses no model calls. It can be a better choice for a restricted request language. These eight cases were used for tuning. Results on them cannot establish generalization. [audit.py](audit.py) independently reconciles the frozen study's labels, raw model streams, calls and calendar records. It is specific to that protocol.

## Adapt the experiment

Review [the adapter](adapter.mjs), [runtime configuration](session.mjs), [tool boundary](tools.mjs) and [example inputs](data/dev). The fixed study loader rejects modified receipts. For new work, generate your own independent source and label files and reference them in a fresh config modeled on `$work/run/lab.json`. Change the candidate, set the hypothesis, and use new groups for the final. The generated port belongs to the temporary server. For manual collection supply your own dedicated loopback Ollama port. See the [host adapter guide](../../docs/experiments/effects.md) and [selection policy](../../docs/experiments/decisions.md).

**Keep this experiment isolated.** A conflict check inside a plugin assumes a single writer and a fresh snapshot. It cannot enforce user consent. The separate [permission example](approved-writes.mjs) requires an exact, single-use grant held by a trusted service. It has its own integration tests and was excluded from the scored model comparisons. A shared calendar needs independent permissions, stale-state handling and concurrency protection. No unattended use on live accounts is supported. Review bundles for private data before sharing.
