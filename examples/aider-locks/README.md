# Test a smaller read-only file in Aider

When you ask [Aider in Ask mode](https://aider.chat/docs/usage/modes.html) about Python dependencies, its read-only context can include thousands of tokens of distribution URLs, sizes and checksums. This example tests whether Aider finds the same versions without those download records. Only the file supplied to `--read` changes; Aider, the project lockfile and the model stay the same.

Read [the result](../../docs/experiments/aider.md) before using this version: applied to every file, the projection failed four more strict JSON responses than the baseline in the held-out comparison. A separate experiment [verifies real edits on disk](EDITING.md) and leaves short files intact, and a follow-up [retries a missing edit once](RETRY.md) and bills both calls.

## Try the filter

[compact.py](compact.py) needs only Python 3.11 or newer and its standard library. In a project with a uv.lock, point `filter` at the script, use your normal Aider model settings, and only ask about data you're willing to share with that model.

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

`compact.py` preserves row order, marks gaps and parses the result again, falling back to the full input if it can't verify that only the package-level `wheels` and `sdist` fields were removed. The view can still contain private registry names and other sensitive text. Never replace the real lockfile with it: download integrity, availability, wheel compatibility and installation all need the full file. For a fixed inventory that needs no natural-language reasoning, a TOML parser is simpler.

## Reproduce the controlled comparison

The recorder runs on macOS with Node 24, `sandbox-exec`, uv and Ollama. [Install the local Agent Lab CLI](../../docs/experiments/cli.md#build-the-package-from-a-checkout) and return to this checkout. Keep the cases, Python environment and live runs in a fresh directory outside any Git worktree, because Aider looks for a parent Git configuration at startup even with `--no-git` and a parent `.git` pointer file can cause a sandbox permission error. Setup downloads public dependency packages, tokenizer tables and immutable GitHub files, but model requests stay on loopback.

Start a dedicated local Ollama process on an unused port rather than reusing a busy inference server, which would distort the timing. The tested model is Qwen3 8B Q4_K_M with digest `500a1f067a9f782620b40bee6f7b0c89e17ae61f686b92c24933e4ca4b2b8b41`; if the tag changes, the adapter rejects it when execution begins.

```sh
OLLAMA_HOST=127.0.0.1:31439 OLLAMA_NUM_PARALLEL=1 OLLAMA_CONTEXT_LENGTH=32768 OLLAMA_NO_CLOUD=1 ollama serve
```

In another terminal, from the repository root, set up the released [Aider 0.86.2](https://pypi.org/project/aider-chat/0.86.2/) and prepare the inputs. If the model is missing, fetch it once with `OLLAMA_HOST=127.0.0.1:31439 ollama pull qwen3:latest`. Keep the same shell and working directory for the run commands that follow.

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

The config points back to the example directory, so keep that read root (`AGENT_LAB_INPUT_ROOT`) for the whole session. Before each pair, [review the static preview and code](../../docs/experiments/trust.md) and substitute that config's digest. The final split needs its own review.

A completed development run can exit 2, because development evidence alone can't authorize adoption. Before continuing, inspect the file Aider actually received, its answer and the evidence links.

```sh
base=$(node -p 'require("./dev.json").result.base.manifest.id')
candidate=$(node -p 'require("./dev.json").result.candidate.manifest.id')
agent-lab inspect "$base" --case dev-01
agent-lab inspect "$candidate" --case dev-01
agent-lab compare "$base" "$candidate"
```

These public cases reproduce a fixed workload, so for a new study, reserve unseen repositories before tuning. Review the script, data and verifier before locking a candidate. The next command runs 96 fresh Aider sessions, three interleaved trials per version on each case. Keep failed runs, and resume an interrupted collection with the same command plus `--resume BASE_RUN_ID`.

```sh
lock=$(shasum -a 256 "$example/compact.py" | cut -d' ' -f1)
node "$example/config.mjs" cases venv 31439 "$lock"
agent-lab doctor --config cases/final-config.json --split final
AGENT_LAB_TRUST_DIGEST=REVIEWED_DIGEST agent-lab pair --config cases/final-config.json --split final --json --jsonl > final.json
```

Check the exit codes and read the reasons. Keep the evidence whatever the decision (trade-off, rejection or inconclusive), and choose fresh paths for the export and report.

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

- [corpus.py](corpus.py) rebuilds and content-checks the 24 [pinned public snapshots](sources.json), each from a different repository: eight for development and 16 for evaluation, including six smaller files and six queries with a missing dependency. Targets come from a fixed sampling rule over unambiguous registry packages. Both references get a query header and line IDs, and the question's names come only from that public header.
- [adapter.mjs](adapter.mjs) runs the preparation script without network access, then launches a separately installed Aider CLI with the resulting file in a fresh sandbox that has no private answers or earlier conversations. A local recorder observes the actual text request, sends one non-streaming inference to Ollama and checks the reply against the CLI output. It counts the whole prompt, including cached input once, plus completion tokens. Both versions use the same per-case, per-trial seed, temperature 0.2, thinking off and a 256-token output limit.
- [grade.mjs](grade.mjs) requires an exact JSON array of three versions or nulls, in order. The host checks the source, the linked package fields and the file that actually reached the model, and it requires the entire package inventory before accepting an absence. The verifier supplies the links, so Aider never has to generate line numbers.
- [audit.py](audit.py) independently reparses the original TOML, checks the projections and recalculates outcomes and costs from a complete bundle. Like the CLI it resamples whole repositories, but with 5,000 draws instead of 2,000, so its interval can differ slightly. Run `verify-bundle` first for Agent Lab's full integrity checks.
- [requests.mjs](requests.mjs) also needs the recording machine's private `.agent-lab` records. It compares paired requests field by field outside the attached file. On top of the CLI's efficiency threshold, it requires at least 25% fewer total tokens, no verified answer lost in any matched pair and at most 10% more total time, and missing, partial or mismatched evidence blocks adoption. Check the dedicated Ollama log for truncation too.

These results cover version lookup in a supplied reference. They don't measure code edits, changes to Aider's reasoning, dollar savings or performance on other models. A bundle includes the original files and answers, so review it before you share it.
