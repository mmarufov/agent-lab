# Measure one Pi extension on CI diagnosis

In this example, Pi runs as a fresh external executable while a trusted Node adapter mediates local inference, records evidence and checks the terminal stream. A separate grader scores the answers against private labels. If you only want to inspect the product, start with the [offline process example](../../docs/experiments/cli.md).

## Local requirements

This adapter was tested on macOS arm64 with Node 24.24.0 and Ollama 0.40.16. The pinned agent is [Pi 1.10.0](https://github.com/earendil-works/pi/tree/23b38e60d3506a7fefc2b31db65e680f4d7a8350) in a read-only configuration. Use the unmodified npm release, and keep Node and the helper binaries in a dedicated, trusted installation. Run from the checkout root with Node 24 and the workspace dependencies installed.

```sh
umask 077
work=$(mktemp -d)
mkdir "$work/data" "$work/bin"
npm install --prefix "$work/pi" --no-save --package-lock=false --ignore-scripts \
  --no-audit --no-fund @earendil-works/pi-coding-agent@1.10.0
cp "$(command -v rg)" "$(command -v fd)" "$work/bin/"
node examples/pi-ci/sample.mjs "$work/data"
node examples/pi-ci/config.mjs "$work/data" "$work/pi/node_modules" "$work/bin"
config="$work/data/lab-dev.json"
```

The sample is original, synthetic and unscored. To use real public jobs, replace the sample preparation with the [curation instructions](CURATION.md). The reference setup used the standalone [ripgrep 16.0.0](https://github.com/BurntSushi/ripgrep/releases/tag/16.0.0) and [fd 10.5.2](https://github.com/sharkdp/fd/releases/tag/v10.5.2) macOS arm64 releases, so make sure your copied binaries can run without access to Homebrew libraries. For a deterministic check with a scripted local provider, run `node --import tsx examples/pi-ci/probe.mts "$config"` from the repository root. It exercises real Pi, grep, find, ls, whole and range reads and the recorder, but it isn't a live model result.

Use an existing local Qwen3 8B installation. The required `qwen3:latest` digest is `500a1f067a9f782620b40bee6f7b0c89e17ae61f686b92c24933e4ca4b2b8b41`, and a tag alone isn't enough. Start a separate server on a free port in another terminal, and keep the port in the generated configuration in sync.

```sh
OLLAMA_HOST=127.0.0.1:31439 OLLAMA_CONTEXT_LENGTH=32768 \
OLLAMA_NUM_PARALLEL=1 OLLAMA_NO_CLOUD=1 ollama serve
```

## Run and inspect

The config refers to files under `examples/pi-ci`, so keep that as the read root for the session. [Review the static preview and code](../../docs/experiments/trust.md) before each run, and replace `REVIEWED_DIGEST` with the approved value for that exact config. Final runs need their own review.

```sh
export AGENT_LAB_INPUT_ROOT="$PWD/examples/pi-ci"
pnpm lab doctor --config "$config"
AGENT_LAB_TRUST_DIGEST=REVIEWED_DIGEST pnpm lab pair --config "$config" --split dev --json > "$work/pair.json"
base=$(node -p 'require(process.argv[1]).result.base.manifest.id' "$work/pair.json")
candidate=$(node -p 'require(process.argv[1]).result.candidate.manifest.id' "$work/pair.json")
pnpm lab inspect "$candidate" --case sample
pnpm lab export "$base" "$candidate" --out "$work/bundle"
pnpm lab verify-bundle "$work/bundle"
pnpm lab report "$work/bundle" --out "$work/report.html"
node examples/pi-ci/recompute.mjs "$work/bundle" "$work/data"
```

Expect exit 1 or 2 from the sample comparison even if both answers are correct, because one task can't establish uncertainty across tasks. Read the JSON before interpreting the result. The single-case sample is also too small to trigger windowing. A scored run uses the [frozen protocol](../../docs/experiments/protocol.md). During a run, check the server with `OLLAMA_HOST=127.0.0.1:31439 ollama ps`, and when all work finishes, stop the dedicated server with Ctrl-C. Nothing is installed into your normal Pi configuration.

## Improve a tool

Start with `pnpm lab run --config "$config" --variant base --split dev` and inspect individual cases before changing anything. Edit only [candidate/index.ts](candidate/index.ts). The empty baseline file means no extension. Validate with `node --test examples/pi-ci/*.test.mjs` and `node --import tsx examples/pi-ci/coverage.mts "$work/data" examples/pi-ci/candidate/index.ts`. The second command runs the hook on full development reads in a sandbox and reports whether the mandatory facts are available, but it doesn't measure what Pi chose to read. For a cheap grep comparison, use `node examples/pi-ci/heuristic.mjs "$work/data"`.

The hook keeps the original numbered lines and marks omissions. To retrieve original text, use `read` with an explicit positive offset and limit, though Pi's own tool limits still apply. Small reads, unrecognized files and failed reads pass through unchanged. The extension is a local package, and after review you can load it in a single Pi session with `pi -e ./examples/pi-ci/candidate/index.ts`. An extension runs code with Pi's privileges, and outside the lab it doesn't inherit the sandbox.

For a development comparison, use `run --variant candidate` and `compare` with the fixed baseline. For the final evaluation, freeze the candidate SHA-256 and give the hash to the independent curator before any jobs are decrypted. After release, run the same config generator with the two extra arguments `final SHA256`, check `pnpm lab doctor --config "$work/data/lab-final.json" --split final` and run `AGENT_LAB_TRUST_DIGEST=REVIEWED_DIGEST pnpm lab pair --config "$work/data/lab-final.json" --split final`. The guest never receives grading data or case names. The local recorder uses the upstream OpenAI-compatible protocol on loopback. Pi's thinking flag is off, but Ollama may still account for reasoning in output usage.

## Test the citation extension

The [held-out comparison](../../docs/experiments/pi-reliability.md) found a narrow improvement, so check the example and its limits before adopting this extension.

Use a fresh data directory and follow the setup above, adding `--citations` to the config command. This loads [a separate extension](citations/index.ts) in the candidate version, and both versions keep full reads. Use a dedicated server, because the recorder unloads Qwen3 on the configured loopback port before each attempt to prevent prompt cache carryover.

```sh
node examples/pi-ci/config.mjs "$work/data" "$work/pi/node_modules" "$work/bin" --citations
config="$work/data/lab-dev.json"
node --import tsx examples/pi-ci/probe.mts "$config"
export AGENT_LAB_INPUT_ROOT="$PWD/examples/pi-ci"
pnpm lab doctor --config "$config"
AGENT_LAB_TRUST_DIGEST=REVIEWED_DIGEST pnpm lab pair --config "$config" --split dev
```

The probe exercises the actual Pi executable with a scripted reply, verifies both versions of the same answer and checks all four tools, while the pair uses live local inference. For a locked final evaluation, append `final SHA256 --citations` after the three directories. The [reliability protocol](../../docs/experiments/pi-reliability-protocol.md) has the controls and pass criteria. After export, `node examples/pi-ci/recompute.mjs "$work/bundle" "$work/data"` checks the frozen release and independently grades both the delivered answers and the candidate's raw drafts. Without the private data directory, the draft scores remain unknown.

An interrupted series keeps its original verdict. If every intended response was captured but grading failed, independent replay with the private inputs can also produce a diagnostic `savedTraceAudit`, but a response that's actually missing suppresses that analysis. Never replace the official verdict with a recovered grade.

To try only the extension from the checkout, run Pi in a disposable working directory containing a numbered `ci.log`, with `-e /absolute/path/to/examples/pi-ci/citations/index.ts` and the [CI task](task.txt). Use the delivered final answer, since a streaming client may already have displayed the draft. The extension expects Pi's built-in read tool and one complete, immutable log per request. It can't fix missing evidence, bad diagnoses, invented quotes or ambiguous matches. As with other extensions, review the code before running it outside the lab.

## Scope and notices

This is an experiment in evidence selection, and [architecture](../../docs/experiments/architecture.md) documents its source and supervision assumptions. Existing compressors include [pi-rtk](https://github.com/mcowger/pi-rtk/blob/626c5c96c5abb533c515437dfc2ad1e9ec7ec9d2/index.ts), but that revision adds configuration tools, changes the system prompt and imports separate modules, so running it unchanged would break this four-tool, single-entry comparison. Nothing here supports a claim that this extension is better than existing compressors.

The CLI package doesn't redistribute Pi, the model, helpers, public CI logs or their labels. Consult the upstream terms for [Pi](https://www.npmjs.com/package/@earendil-works/pi-coding-agent/v/1.10.0), [Qwen3](https://huggingface.co/Qwen/Qwen3-8B), [Ollama](https://github.com/ollama/ollama), [fd](https://github.com/sharkdp/fd) and [ripgrep](https://github.com/BurntSushi/ripgrep). The [curation record](CURATION.md) covers log provenance, access and retention limits. The [MIT license](../../LICENSE) applies to Agent Lab's original code.
