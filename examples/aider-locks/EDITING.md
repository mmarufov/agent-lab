# Verify an Aider edit on disk

Aider can report that it applied a change even when the file still has the old values. This experiment checks whether Aider still saves the correct file when it updates dependency pins from a smaller read-only reference. For the follow-up that sends a fresh full-context request after a missing edit, see [Retry a missing edit once](RETRY.md).

The two versions differ only in the reference passed to Aider. The baseline gets the real `uv.lock` bytes. The candidate, [edit-policy.py](edit-policy.py), leaves inputs below 5,000 bytes intact and runs [compact.py](compact.py) on larger ones. The helper checks the TOML again and falls back to the complete input if the projection could hide other fields.

## Try the preparation step

Both scripts need Python 3.11 or newer and no third-party packages. From a project with a uv.lock, write the reference to a new temporary file and inspect it.

```sh
example=/path/to/agent-lab/examples/aider-locks
reference=$(mktemp)
python3 -B "$example/edit-policy.py" < uv.lock > "$reference"
wc -c uv.lock "$reference"
```

Then attach it to an Aider session with `--read "$reference"`, and remove it after the session. Use it only for questions about locked dependencies, and use the full file when in doubt. Never install from it or overwrite the real lockfile with it, because distribution details and installation need the original. The output can still contain private registry names or URLs.

## Run both versions

Follow [the setup through corpus preparation](README.md#reproduce-the-controlled-comparison) and stop before running an Ask comparison. Keep the same `example`, `py` and `work` variables, the local Ollama service on port 31439, and the fresh directory with the installed CLI on PATH. These commands create new configurations and reports, so begin another study in a new working directory.

```sh
cd "$work"
"$py" -B "$example/edit-config.py" cases venv
agent-lab doctor --config cases/edit.json
agent-lab pair --config cases/edit.json --split dev --json > edit-dev.json
```

A complete development pair can exit 2, because promotion requires a held-out run. Compare the model's response with the file it wrote, and review the candidate before going further.

```sh
base=$(node -p 'require("./edit-dev.json").result.base.manifest.id')
candidate=$(node -p 'require("./edit-dev.json").result.candidate.manifest.id')
agent-lab inspect "$base" --case dev-08
agent-lab inspect "$candidate" --case dev-08
agent-lab report "$base" "$candidate" --out edit-dev.html
```

For the separate evaluation, the next commands fetch and verify the frozen GitHub inputs, lock the entry script and run 96 fresh sessions: three trials per repository and version, sharing the seed within each pair. The runtime fingerprint also binds the shared helper, installed Aider code, dependency versions and recorder. To recover from an interruption, use the same pair command with `--resume BASE_RUN_ID`.

```sh
lock=$(shasum -a 256 "$example/edit-policy.py" | cut -d' ' -f1)
"$py" -B "$example/edit-config.py" edit-cases venv --lock "$lock"
agent-lab doctor --config edit-cases/edit.json --split final
agent-lab pair --config edit-cases/edit.json --split final --json --jsonl > edits.json
```

Check the exit code and the reasons. Keep runs that fail or show a trade-off, and don't replace a failed answer with another sample. Once both versions finish, export them and run the independent checks.

```sh
base=$(node -p 'require("./edits.json").result.base.manifest.id')
candidate=$(node -p 'require("./edits.json").result.candidate.manifest.id')
agent-lab export "$base" "$candidate" --out edit-evidence
agent-lab verify-bundle edit-evidence
agent-lab report edit-evidence --out edit-report.html
"$py" -B "$example/edit-audit.py" edit-evidence
node "$example/edit-requests.mjs" edit-evidence
```

[edit-audit.py](edit-audit.py) checks complete bundles offline with Python's TOML parser. [edit-requests.mjs](edit-requests.mjs) must run on the recording machine, and it checks the private payloads, disk records and matching inputs. To adopt the candidate, require no lost verified edits in any pair, no new unsupported changes, at least 25% savings in both total tokens and tokens per verified edit, a positive lower savings bound and no more than 10% extra elapsed time. Check the dedicated Ollama log for truncation as well.

## How the test works

Each attempt starts a new sandbox and process running an unmodified Aider 0.86.2 CLI in whole-file editing mode. The project is a disposable directory with two files: a public, unnumbered lockfile that supplies the evidence, and a generated `constraints.txt` with three placeholder pins set to `0.0.0`. Aider must set each pin to the exact locked version, leave any absent dependency unchanged, and keep the header, line order and final newline.

The [trusted adapter](edit-adapter.mjs) runs the proposed file preparation separately, without network access. Aider can write in its disposable workspace and send a single text request to the local recorder, which captures both actual inputs, the provider response and token usage. After Aider exits, the host checks the project tree, reads the target file and verifies that the reference is unchanged. In the report, the resulting file is the agent answer; expand the original model answer to see what Aider received. Full request and disk records stay private.

The [independent verifier](edit-grade.mjs) checks all three pins together. An unchanged file is a failed task, and a wrong modification is an unsupported change. For every pin that should change, the host links the expected version to the original package and version rows without putting line numbers in Aider's context, and references can't point to an inserted omission marker. For a missing dependency, the verifier requires all package names to be visible.

Development uses eight public projects. The [16 evaluation snapshots](edit-sources.json) are disjoint from both splits of the earlier [Ask experiment](README.md): they're the next eligible files from the same searches after excluding every previously used project and content hash. The first twelve are 5,000–21,000 bytes and the last four are 1,200–4,500 bytes. Four cases include a missing dependency. These are now public replay inputs, so use new, unseen projects for future tuning.

This experiment tests one narrowly defined text edit on real public data with generated targets. It measures full model tokens, including cached input and failures, but not dollars, completion of arbitrary repository issues or the relative merits of different agents. For simple pin synchronization, a deterministic script can do the task without a model.
