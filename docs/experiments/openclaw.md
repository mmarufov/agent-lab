# Try your own OpenClaw calendar policy

A scheduling assistant can say “MOVED” after a failed write, or double-book a meeting while claiming success. This starter tests changes to the calendar tools that [OpenClaw runs locally](https://docs.openclaw.ai/cli/agent). Each attempt starts with a new fictional calendar on a disposable Radicale server. An independent grader compares the saved calendar and every accepted write with your reviewed expectations. It also checks that the model received the request and calendar, then replied with the right decision.

For the recorded results and a replay that needs only Node 24, see the [OpenClaw case study](https://github.com/mmarufov/agent-lab/tree/main/docs/experiments/openclaw). The experiment below runs a fresh comparison on separate development cases.

## Run a comparison

Review this starter and the CLI before launching. The launcher itself is a trusted local script. The explicit `--allow-local-runtime` flag authorizes dependency installation, loopback servers and host code for one development study. Pass it only after inspecting the launcher, adapter, verifier, helpers and dependency files. Custom policies execute in the guest. This script uses one attempt per request per version. It has no calendar credentials or hosted model key.

The launcher checks a static plan against the starter files, permits input reads under this starter's directory and passes the matching review digest only to the single `iterate` child. The digest covers the generated configuration and listed host files, including the starter lockfiles. It does not verify every installed dependency or isolate host code. Keep the files unchanged throughout the run. Never export a blanket approval into your shell.

Use macOS with `sandbox-exec`, Node 24.16 or newer in the 24 series, [pnpm 12.10.1](https://pnpm.io/installation), [uv](https://docs.astral.sh/uv/) and Ollama. Have the local 8B `qwen3:latest` model ready. The launcher checks the digest in `recorder.mjs` and never replaces your model. It starts its own local Ollama process with cloud access disabled.

Before installing anything, the launcher checks the pinned runtime files and runs `pnpm audit` against the public npm registry. This sends dependency names and versions and needs network access even with cached packages. Any reported vulnerability, failed audit or unreadable result stops setup. Inspect `pnpm audit` in the new directory, then retry in another fresh directory with a reviewed starter. For offline work use `agent-lab demo --framework openclaw`.

The frozen install keeps OpenClaw 2026.12.16 and uses a new Node-only dependency tree. It updates `minimatch` and omits the npm CLI used for [Bun plugin installation](https://docs.openclaw.ai/install/bun-compatibility), which would bring vulnerable bundled dependencies into the guest. Use the launcher to keep those [pnpm overrides](https://pnpm.io/settings/dependency-resolution#overrides) in effect. The recorded study retains its original evidence. A fresh run does not recreate the historical dependency tree.

**What you authorize on your Mac.** pnpm skips package scripts during installation. The first `openclaw.mjs --version` check lets OpenClaw complete its own preinstall and postinstall steps on the host, even for `--check`. The launcher sets `HOME` and `TMPDIR` to a private directory and clears `PATH`. The process still runs with your user permissions. Review the pinned OpenClaw release before proceeding. The guest sandbox applies to the later agent sessions.

For Python 3.12, `uv` accepts only wheels matching the SHA-256 hashes in `runtime/requirements.txt`. The npm audit covers only Node dependencies.

```sh
agent-lab init calendar-study --framework openclaw
cd calendar-study
node try-local.mjs run-1 --allow-local-runtime --conflicts
```

This compares `localized.mjs`, which displays events in the user's timezone, with `conflicts.mjs`, which also checks for overlaps. The included eight development requests were used for tuning. Omit `--conflicts` to try the broader experimental `safe.mjs` policy. Despite its filename, that policy missed approval requirements in the original study. Use `--check` in a separate new directory for dependency installation and preflight without inference. The portable starter includes the CLI. From a source checkout, follow the generated README's `--cli` instruction.

## Compare two policies

Use `--base` with `--policy` to compare two versions on the same requests. Here the candidate blocks a proposed rewrite of an unchanged start and all later moves in that request. It can also block a legitimate correction. The eight starter requests may never trigger this behavior. To inspect the recorded failure and repair, use `agent-lab demo --framework openclaw --bundle study --out result.html` and see `study/README.md`.

```sh
node try-local.mjs run-guard --allow-local-runtime --base conflicts.mjs --policy unchanged.mjs
```

Substitute your own files or add `--scenarios scenarios.json` to test your cases. The launcher saves both modules in `run-guard/custom/` and records their original relative paths and SHA-256 hashes in `receipt.json`. Omit `--base` to compare against `localized.mjs`.

## Bring your own cases and policy

Run these in the new starter directory. The first request permits a move that ends exactly when the next event starts. The second asks for an overlapping slot. The examples share a group because they are closely related.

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

Change `my-policy.mjs` to test a different design. It is a single ES module loaded in the guest. Export `view(response, timezone)` for the calendar display and `move(args, timezone, write)` for proposals. The latter may reject a proposal or call `write({id, start})`. Keep the list of events, IDs, titles and instants intact. See `tools.mjs` for the full plugin contract. The launcher checks syntax before installation. Execution tests behavior. Each new run needs a fresh directory. You can use `--policy` alone with the frozen requests or `--scenarios` with a built-in policy.

Use a JSON array of 1–100 fictional development scenarios. Each needs a unique `id`, a request, a named timezone or UTC, 1–32 non-overlapping events and a reviewed decision. Event timestamps are UTC to the second. Events may also have `location` and `description`. `MOVED` requires one existing event ID and its new start in `move`. Agent Lab preserves the duration and all other fields. Omit `move` for `CONFLICT`, `AMBIGUOUS` or `APPROVAL`. The compiler checks structure and calendars. You must verify what the user actually meant, including offsets, ambiguity and permissions.

Use existing project-relative paths with no spaces, symlinks or hidden directories. Limits are 64 KiB per policy, 1 MiB per scenario file and 8192 bytes per compiled input. Keep personal information and secrets out of the files. The generated `custom/` directory in the run holds separate numbered sources and private labels when supplied, any custom policies, and a hash receipt. Frozen study files remain unchanged.

## Read the evidence

A development run can exit 2 for hold or 1 for reject. Check `run-2/iteration.json` for the decision or an error and open `run-2/review.html` for matched attempts. After the server stops, review and gate the portable evidence locally.

```sh
node agent-lab.mjs verify-bundle run-2/evidence
node agent-lab.mjs gate run-2/evidence --require authorized --require history
```

The gate checks every candidate task, including the required permissions and write history checks. A duplicate or reverted write can fail even if the final calendar looks right. A developer-authored example can catch a regression. It cannot establish generalization or promote a version. This experiment tests a plugin on isolated calendars with one writer. Shared calendars need service-side permissions and concurrency controls. Never connect this starter to a personal calendar or production account. Review exported evidence for sensitive information before sharing.
