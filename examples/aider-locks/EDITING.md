# Verify an Aider edit on disk

For the follow-up using a fresh full-context request after a missing edit, see [Retry a missing edit once](RETRY.md).

Aider can report that it applied a change even when the file still has the old values. This experiment asks a concrete question. If we give Aider a smaller read-only reference when updating dependency pins, does it still save the correct file?

The only difference between variants is the reference passed to Aider. The baseline gives Aider the real `uv.lock` bytes. [edit-policy.py](edit-policy.py) leaves inputs below 5,000 bytes intact and uses [compact.py](compact.py) on larger inputs. The helper checks the TOML again and falls back to the complete input if the projection could hide other fields. Use this only for questions about locked dependencies. The original is needed for distribution details and for installation.

## Try the preparation step

The two scripts need Python 3.11 or newer and no third-party packages. From a project with a uv.lock, write the reference to a new temporary file. Inspect it before using it as a read-only reference in an Aider session.

```sh
example=/path/to/agent-lab/examples/aider-locks
reference=$(mktemp)
python3 -B "$example/edit-policy.py" < uv.lock > "$reference"
wc -c uv.lock "$reference"
```

Attach the temporary file with `--read "$reference"`. Never install from it or overwrite the real lockfile. Remove the temporary file after the session. The output can still contain private registry names or URLs. Use the full file when in doubt.

## What is being tested

Each run uses an unmodified Aider 0.86.2 CLI in whole-file editing mode. The project is a disposable directory containing two files. A public unnumbered lockfile supplies the evidence. A generated `constraints.txt` has three placeholder pins set to `0.0.0`. Aider must set each pin to the exact locked version and leave any absent dependency unchanged. The header, line order and final newline must survive. A new sandbox and process start for each attempt.

The [trusted adapter](edit-adapter.mjs) runs the proposed file preparation separately without network access. Aider can write in its disposable workspace and send a single text request to the local recorder. The recorder captures both actual inputs, the provider response and token usage. After Aider exits, the host checks the project tree, reads the target file and verifies that the reference is unchanged. The resulting file is the agent answer in the report. Expand the original model answer to see what Aider received. Full request and disk records stay private.

The [independent verifier](edit-grade.mjs) checks all three pins together. An unchanged file is a failed task even if Aider says it applied an edit. A wrong modification is an unsupported change. The host links each positive version to original package and version rows without putting line numbers in Aider's context. References cannot point to an inserted omission marker. For a missing dependency the verifier requires all package names to be visible.

Development uses eight public projects. The [16 evaluation snapshots](edit-sources.json) are disjoint from both splits of the earlier [Ask experiment](README.md). They are the next eligible files from the same searches after excluding every previously used project and content hash. The first twelve are 5,000–21,000 bytes and the last four are 1,200–4,500 bytes. Four cases include a missing dependency. These are public replay inputs. For future tuning use new unseen projects.

## Run both versions

Follow [the setup through corpus preparation](README.md#reproduce-the-controlled-comparison). Stop before running an Ask comparison. Keep the same `example`, `py`, `work` and local Ollama service on port 31439. Use the fresh directory with the installed CLI on PATH. Setup commands create new configurations and reports. Use a new working directory to begin another study.

```sh
cd "$work"
"$py" -B "$example/edit-config.py" cases venv
agent-lab doctor --config cases/edit.json
agent-lab pair --config cases/edit.json --split dev --json > edit-dev.json
```

A complete development pair can exit 2 because promotion requires a held-out run. Compare the model response with the file it wrote and review the candidate before going further.

```sh
base=$(node -p 'require("./edit-dev.json").result.base.manifest.id')
candidate=$(node -p 'require("./edit-dev.json").result.candidate.manifest.id')
agent-lab inspect "$base" --case dev-08
agent-lab inspect "$candidate" --case dev-08
agent-lab report "$base" "$candidate" --out edit-dev.html
```

For the separate evaluation, the following commands fetch and verify the frozen GitHub inputs, lock the entry script and run **96 fresh sessions**. The runtime fingerprint also binds the shared helper, installed Aider code, dependency versions and recorder. Three trials per repository and variant share the seed within each pair. When recovering an interruption use the same pair command with `--resume BASE_RUN_ID`. Do not replace a failed answer with another sample.

```sh
lock=$(shasum -a 256 "$example/edit-policy.py" | cut -d' ' -f1)
"$py" -B "$example/edit-config.py" edit-cases venv --lock "$lock"
agent-lab doctor --config edit-cases/edit.json --split final
agent-lab pair --config edit-cases/edit.json --split final --json --jsonl > edits.json
```

Check the exit and the reasons. Preserve runs that fail or show a trade-off. After both variants finish, export them and run the independent checks.

```sh
base=$(node -p 'require("./edits.json").result.base.manifest.id')
candidate=$(node -p 'require("./edits.json").result.candidate.manifest.id')
agent-lab export "$base" "$candidate" --out edit-evidence
agent-lab verify-bundle edit-evidence
agent-lab report edit-evidence --out edit-report.html
"$py" -B "$example/edit-audit.py" edit-evidence
node "$example/edit-requests.mjs" edit-evidence
```

[edit-audit.py](edit-audit.py) checks complete bundles offline using Python's TOML parser. [edit-requests.mjs](edit-requests.mjs) requires the recording machine and checks private payloads, disk records and matching inputs. Require no lost verified edits in any pair, no new unsupported changes, at least 25% savings in both total tokens and tokens per verified edit, a positive lower savings bound and no more than 10% extra elapsed time. Check the dedicated Ollama log for truncation as well.

This experiment tests one narrowly defined text edit on real public data and generated targets. It measures full model tokens including cached input and failures. It does not measure dollars, completion of arbitrary repository issues or the relative merits of different agents. For simple pin synchronization, a deterministic script can do the task without a model.
