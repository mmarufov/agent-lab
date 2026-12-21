# Test a smaller read-only file in Aider

If you ask [Aider in Ask mode](https://aider.chat/docs/usage/modes.html) about Python dependencies, its read-only context can include thousands of tokens of distribution URLs, sizes and checksums. This example tests whether Aider can look up the same versions without those download records. The candidate changes the file supplied to `--read`. Aider, the project lockfile and the model stay unchanged.

**Read the result before using this version.** The unconditional projection failed four extra strict JSON responses in the held-out comparison. For the separate experiment that verifies real edits on disk and leaves short files intact, see [Verify an Aider edit](EDITING.md). A follow-up [retries a missing edit once](RETRY.md) and bills both calls.

## Inspect the first change

Run [compact.py](compact.py) with Python 3.11 or newer. It uses only the standard library. In a project with a uv.lock, point `filter` at the script. Use your normal Aider model settings and ask only about data you intend to share with that model.

```sh
filter=/path/to/agent-lab/examples/aider-locks/compact.py
(
  set -e
  work=$(mktemp -d)
  trap 'rm -f "$work/versions.txt" && rmdir "$work"' EXIT
  python3 "$filter" < uv.lock > "$work/versions.txt"
  aider --chat-mode ask --read "$work/versions.txt" \
    --message 'Which versions of httpx and requests does this project lock? Say if either is absent.'
)
```

Use the full lockfile for download integrity, availability, wheel compatibility or installation. Never replace the real lockfile with this view. `compact.py` preserves row order, marks gaps and parses the result again. It falls back to the full input if it cannot verify that only the package-level `wheels` and `sdist` fields were removed. The reference can still contain private registry names and other sensitive text. For a fixed inventory with no need for natural-language reasoning, using a TOML parser directly is simpler.

## Reproduce the controlled comparison

The recorder runs on macOS with Node 24, `sandbox-exec`, uv and Ollama. [Install the local Agent Lab CLI](../../docs/experiments/cli.md#build-the-package-from-a-checkout) and return to this checkout. Use a fresh directory outside Git worktrees for the cases, the Python environment and live runs. Aider looks for a parent Git configuration at startup even with `--no-git`. A parent `.git` pointer file can cause a sandbox permission error. Setup downloads public dependency packages, tokenizer tables and immutable GitHub files. The model requests stay on loopback.

Start a dedicated local Ollama process on an unused port. The tested model is Qwen3 8B Q4_K_M with digest `500a1f067a9f782620b40bee6f7b0c89e17ae61f686b92c24933e4ca4b2b8b41`. If the tag changes, the adapter rejects it when execution begins. Do not reuse a busy inference server for timing.

```sh
OLLAMA_HOST=127.0.0.1:31439 OLLAMA_NUM_PARALLEL=1 OLLAMA_CONTEXT_LENGTH=32768 OLLAMA_NO_CLOUD=1 ollama serve
```

In another terminal, from the repository root, set up the released [Aider 0.86.2](https://pypi.org/project/aider-chat/0.86.2/) and prepare the inputs. Fetch the specified model once with `OLLAMA_HOST=127.0.0.1:31439 ollama pull qwen3:latest` if it is missing. Keep the same shell and working directory for the run commands.

```sh
example="$PWD/examples/aider-locks"
work=$(mktemp -d)
export UV_PYTHON_INSTALL_DIR="$work/python"
uv python install 3.12 --no-bin
uv venv --managed-python --python 3.12 "$work/venv"
py="$work/venv/bin/python"
uv pip install --python "$py" 'aider-chat==0.86.2'
TIKTOKEN_CACHE_DIR="$work/venv/tiktoken" "$py" -I -c 'import tiktoken; tiktoken.get_encoding("cl100k_base"); tiktoken.get_encoding("o200k_base")'
"$py" "$example/corpus.py" --out "$work/cases"
node "$example/config.mjs" "$work/cases" "$work/venv" 31439
cd "$work"
export AGENT_LAB_INPUT_ROOT="$example"
agent-lab doctor --config cases/dev-config.json
AGENT_LAB_TRUST_DIGEST=REVIEWED_DIGEST agent-lab pair --config cases/dev-config.json --split dev --json > dev.json
```

The config points back to the example directory. Keep that read root for the session. Before each pair, [review the static preview and code](../../docs/experiments/trust.md) and substitute the digest for that specific config. The final split needs a separate review.

Development evidence alone cannot authorize adoption. A completed development run can exit 2. Check the result before continuing. Inspect the actual file Aider received, its answer and the evidence links.

```sh
base=$(node -p 'require("./dev.json").result.base.manifest.id')
candidate=$(node -p 'require("./dev.json").result.candidate.manifest.id')
agent-lab inspect "$base" --case dev-01
agent-lab inspect "$candidate" --case dev-01
agent-lab compare "$base" "$candidate"
```

For a new study reserve unseen repositories before tuning. These public examples reproduce a fixed workload. Review the script, data and verifier before locking a candidate. This next command runs **96 fresh Aider sessions**. Final collection takes three trials per variant and interleaves the order. Keep failed runs. For an interrupted collection use the same command with `--resume BASE_RUN_ID`.

```sh
lock=$(shasum -a 256 "$example/compact.py" | cut -d' ' -f1)
node "$example/config.mjs" cases venv 31439 "$lock"
agent-lab doctor --config cases/final-config.json --split final
AGENT_LAB_TRUST_DIGEST=REVIEWED_DIGEST agent-lab pair --config cases/final-config.json --split final --json --jsonl > final.json
```

Keep the evidence even on a trade-off, rejection or inconclusive decision. Check exit codes and read the reasons. Choose fresh paths for the export and report.

```sh
base=$(node -p 'require("./final.json").result.base.manifest.id')
candidate=$(node -p 'require("./final.json").result.candidate.manifest.id')
agent-lab export "$base" "$candidate" --out evidence
agent-lab verify-bundle evidence
agent-lab report evidence --out report.html
"$py" "$example/audit.py" evidence
node "$example/requests.mjs" evidence
```

## What the checks establish

- [corpus.py](corpus.py) rebuilds the 24 [pinned public snapshots](sources.json) with content checks. The files come from distinct repositories. Eight are for development and 16 for evaluation. Six are smaller files and six queries include a missing dependency. Targets come from a fixed sampling rule over unambiguous registry packages. A query header and line IDs are added to both references. The names in the question come only from the public header.
- [adapter.mjs](adapter.mjs) runs the preparation script without network access, then launches a separate installed Aider CLI with the resulting file. A fresh sandbox has neither private answers nor prior conversations. A local recorder observes the actual text request, sends one non-streaming inference to Ollama and checks the reply against CLI output. It counts the whole prompt, including cached input once, plus completion tokens. Both arms use the same per-case, per-trial seed, temperature 0.2, thinking off and a 256-token output limit.
- [grade.mjs](grade.mjs) requires an exact JSON array of three versions or nulls in order. The host checks the source, linked package fields and the file that actually reached the model. It requires the entire package inventory for absence. The verifier supplies the links. Aider never has to generate line numbers.
- [audit.py](audit.py) independently reparses the original TOML, checks the projections and recalculates outcomes and costs from a complete bundle. Its independent 5,000-draw interval can differ slightly from the CLI's 2,000 draws. Both resample whole repositories. Use `verify-bundle` first for full Agent Lab integrity checks.
- [requests.mjs](requests.mjs) also needs the recording machine's private `.agent-lab` records. It compares paired requests field by field outside the attached file. Beyond the CLI's efficiency threshold, it requires at least 25% fewer total tokens, no verified answer lost in any matched pair and at most 10% more total time. Missing, partial or mismatched evidence blocks adoption. Also check the dedicated Ollama log for truncation.

These results describe version lookup in a supplied reference. They do not measure code edits, changes to Aider's reasoning, dollar savings or performance on other models. A bundle includes original files and answers. Review it before sharing.
