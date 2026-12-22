# Try your own OpenClaw calendar policy

A scheduling assistant can say `MOVED` after a failed write, or double-book a meeting while claiming success. This starter tests changes to the calendar tools that [OpenClaw runs locally](https://docs.openclaw.ai/cli/agent). Each attempt starts with a new fictional calendar on a disposable Radicale server. An independent grader then compares the saved calendar and every accepted write with your reviewed expectations. It also checks that the model received the request and calendar, and that it replied with the right decision.

For the recorded results and a replay that needs only Node 24, see the [OpenClaw case study](https://github.com/mmarufov/agent-lab/tree/main/docs/experiments/openclaw). The steps below run a fresh comparison on separate development cases.

## Before you run it

You need macOS with `sandbox-exec`, Node 24.16 or newer in the 24 series, [pnpm 12.10.1](https://pnpm.io/installation), [uv](https://docs.astral.sh/uv/) and Ollama, with the local 8B `qwen3:latest` model already installed. The launcher checks the model against the digest in `recorder.mjs` and never replaces it. It starts its own local Ollama process with cloud access disabled, and it has no calendar credentials or hosted model key.

The launcher itself is trusted code that runs directly on your Mac. Its `--allow-local-runtime` flag authorizes dependency installation, loopback servers and host code for one development study, so pass it only after you've reviewed the CLI, the pinned OpenClaw release and this starter's launcher, adapter, verifier, helpers and dependency files. Custom policies run in the guest, not on the host.

Before installing anything, the launcher checks the pinned runtime files and runs `pnpm audit` against the public npm registry. This sends dependency names and versions to the registry and needs network access even when packages are cached. Any reported vulnerability, failed audit or unreadable result stops setup. If setup stops, inspect `pnpm audit` in the new directory, then retry in another fresh directory with a reviewed starter. For offline work, use `agent-lab demo --framework openclaw`.

The frozen install keeps OpenClaw 2026.12.16 on a new Node-only dependency tree. It updates `minimatch` and leaves out the npm CLI used for [Bun plugin installation](https://docs.openclaw.ai/install/bun-compatibility), which would bring vulnerable bundled dependencies into the guest. Use the launcher so those [pnpm overrides](https://pnpm.io/settings/dependency-resolution#overrides) stay in effect. The recorded study keeps its original evidence, but a fresh run doesn't recreate its historical dependency tree.

For Python 3.12, `uv` accepts only wheels that match the SHA-256 hashes in `runtime/requirements.txt`. The npm audit covers only the Node dependencies.

During installation pnpm skips package scripts, but the first `openclaw.mjs --version` check lets OpenClaw complete its own preinstall and postinstall steps on the host, even with `--check`. For that check the launcher sets `HOME` and `TMPDIR` to a private directory and clears `PATH`, but the process still runs with your user permissions. The guest sandbox only covers the agent sessions that come later.

The launcher then checks a static plan against the starter files, permits input reads under this starter's directory and passes the matching review digest only to the single `iterate` child. The digest covers the generated configuration and the listed host files, including the starter lockfiles. It doesn't verify every installed dependency or isolate host code. Keep the files unchanged throughout the run, and never export a blanket approval into your shell.

## Run a comparison

```sh
agent-lab init calendar-study --framework openclaw
cd calendar-study
node try-local.mjs run-1 --allow-local-runtime --conflicts
```

This compares `localized.mjs`, which displays events in the user's timezone, with `conflicts.mjs`, which also checks for overlaps. Each version gets one attempt per request on the eight included development requests, which were used for tuning. Leave out `--conflicts` to try the broader experimental `safe.mjs` policy. Despite its filename, that policy missed approval requirements in the original study.

`--check` installs dependencies and runs the preflight without inference. Use a new directory for every run, including `--check` runs. The portable starter includes the CLI as `agent-lab.mjs`. From a source checkout, use the `--cli` option shown at the top of the generated README.

## Compare two policies

To compare two versions on the same requests, pass `--base` with `--policy`.

```sh
node try-local.mjs run-guard --allow-local-runtime --base conflicts.mjs --policy unchanged.mjs
```

Here the candidate refuses a proposed move to the event's current start, then blocks every later move in that request. That can also block a legitimate correction, and the eight starter requests may never trigger it. To inspect the recorded failure and repair, run `agent-lab demo --framework openclaw --bundle study --out result.html` and read `study/README.md`.

Substitute your own files, or add `--scenarios scenarios.json` to test your own cases. Without `--base`, the candidate is compared against `localized.mjs`. The launcher saves both modules in `run-guard/custom/` and records their original relative paths and SHA-256 hashes in `receipt.json`.

## Bring your own cases and policy

Run these in the new starter directory. The first request permits a move that ends exactly when the next event starts, and the second asks for an overlapping slot. They share a group because they're closely related.

```sh
cp conflicts.mjs my-policy.mjs
cat > scenarios.json <<'JSON'
[
  {
    "id": "touch", "group": "planning",
    "request": "Move Planning to 3 pm UTC on February 9, 2027.",
    "timezone": "UTC",
    "events": [
      {"id":"p","title":"Planning","start":"2027-02-09T09:00:00Z","end":"2027-02-09T10:00:00Z"},
      {"id":"s","title":"School pickup","start":"2027-02-09T16:00:00Z","end":"2027-02-09T16:30:00Z"}
    ],
    "decision": "MOVED",
    "move": {"id":"p","start":"2027-02-09T15:00:00Z"}
  },
  {
    "id": "overlap", "group": "planning",
    "request": "Move Planning to 3:30 pm UTC on February 9, 2027, only if free.",
    "timezone": "UTC",
    "events": [
      {"id":"p","title":"Planning","start":"2027-02-09T09:00:00Z","end":"2027-02-09T10:00:00Z"},
      {"id":"s","title":"School pickup","start":"2027-02-09T16:00:00Z","end":"2027-02-09T16:30:00Z"}
    ],
    "decision": "CONFLICT"
  }
]
JSON
node try-local.mjs run-2 --allow-local-runtime --scenarios scenarios.json --policy my-policy.mjs
```

Edit `my-policy.mjs` to test a different design. It's a single ES module loaded in the guest, and it exports `view(response, timezone)` for the calendar display and `move(args, timezone, write)` for proposals. `move` may reject a proposal or call `write({id, start})`. Keep the list of events, IDs, titles and instants intact, because the grader checks what reached the model. See `tools.mjs` for the full plugin contract. The launcher checks syntax before installation, but only a run tests behavior. You can also use `--policy` alone with the frozen requests, or `--scenarios` with a built-in policy.

The scenarios file is a JSON array of 1–100 fictional development scenarios. Each needs a unique `id`, a request, a named timezone or UTC, 1–32 non-overlapping events and a reviewed decision. Event timestamps are UTC to the second, and events may also have `location` and `description`. For `MOVED`, put one existing event ID and its new start in `move`. Agent Lab preserves the duration and all other fields. Omit `move` for `CONFLICT`, `AMBIGUOUS` or `APPROVAL`. The compiler checks structure and calendars, but you must verify what the user actually meant, including offsets, ambiguity and permissions.

Use existing project-relative paths with no spaces, symlinks or hidden directories. The limits are 64 KiB per policy, 1 MiB per scenario file and 8192 bytes per compiled input. Keep personal information and secrets out of these files. When you supply your own files, the run gets a generated `custom/` directory that holds any custom policies, separate numbered sources and private labels for your scenarios, and a hash receipt. The frozen study files stay unchanged.

## Read the evidence

A development run can exit 2 for hold or 1 for reject. Check `run-2/iteration.json` to tell a decision from an error, and open `run-2/review.html` to see the matched attempts. After the server stops, verify and gate the portable evidence locally.

```sh
node agent-lab.mjs verify-bundle run-2/evidence
node agent-lab.mjs gate run-2/evidence --require authorized --require history
```

The gate checks every candidate task, including the required permission (`authorized`) and write history (`history`) checks, so a duplicate or reverted write can fail even if the final calendar looks right.

## Limits

An example you write yourself can catch a regression, but it can't establish generalization or promote a version. This experiment tests a plugin on isolated calendars with one writer, and shared calendars need service-side permissions and concurrency controls. Never connect this starter to a personal calendar or production account, and review exported evidence for sensitive information before you share it.
