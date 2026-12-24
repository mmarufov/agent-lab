# Connect a local agent

To connect an agent and install the skills together, run `agent-lab setup --skills` from the root of the project, using Node 24. Use `agent-lab install` if you only want the skill recipes. For [supported JavaScript SDKs](frameworks.md), use `--model` with a local model and check the integration constraints. Setup needs no account, browser login or server. It inspects a short list of known paths and never executes project code, installs dependencies, contacts a model or reads environment files. What it does depends on what it finds:

- If `lab.json` or `.agent-lab/setup/lab.json` already exists, setup preserves it and suggests the next command. Adapters and verifiers are executable host code, so review them yourself before running them.
- If exactly one of `agent.mjs`, `src/agent.mjs` and `prompt.txt` exists, setup copies it and generates an experiment. Use `--entry` to choose a different project-relative ESM file or system prompt. Existing setups take precedence and can't be overwritten.
- Otherwise setup returns discovery hints, and the JSON result has `status: "discovery"` and `config: null`. Known dependencies hint at what might be installed, but finding a framework doesn't mean the integration works.

The optional `--skills` flag writes the same recipe to [Codex's project skill directory](https://learn.chatgpt.com/docs/build-skills) and [Claude Code's project skill directory](https://code.claude.com/docs/en/skills). Identical copies are reused and local edits are preserved.

## Keep experiments separate as the project changes

Setup copies your entry point and examples once, so to test a change, edit the saved candidate. Rerunning setup compares the source and cases with the fingerprints taken at setup. If either changed, or you added cases after a probe, it exits 2 with `result.origin.stale` and leaves the saved configuration intact.

Setup stages files privately and publishes the snapshot only after every file is written, so if your case data is invalid, fix it and repeat the same command. Use one spelling per group across all rows: `Billing` and `billing` conflict.

To evaluate updated files in the same project, prepare `agent-lab.cases.json` and choose an unused name. For example, after adding labels to a standalone function project, run:

```sh
agent-lab setup --name labeled-1 --entry agent.mjs
agent-lab run --variant base --config .agent-lab/setups/labeled-1/lab.json
```

Use the returned `result.config` as `--config FILE` on every later run, iteration, history or restore for that study. A named setup has its own version history and leaves the default project unchanged. Names have up to 80 letters, digits, underscores or hyphens and begin with a letter or digit. For a different prompt, add `--entry prompt.txt --model MODEL`. Rerunning a name preserves all its earlier files. Within a study you can append development controls directly to the saved configuration, but keep all earlier controls unchanged and keep held-out groups separate.

For an entry other than `agent.mjs`, `src/agent.mjs` or `prompt.txt`, repeat the original `--entry FILE` on setup, doctor, run, pair and iterate, and always name the original file explicitly when creating a fresh named snapshot. Pass an entry that begins with a dash as `--entry=-agent.mjs`. The receipt stores a digest of the path, and the CLI never follows paths supplied by an untrusted receipt. To display follow-up commands, setup and a baseline-only `start` may save the project-relative entry name privately, for example for the next command in `history`. The CLI checks it against the path digest before showing it, and a saved hint never gives permission to read a project file. To regenerate history for an older custom snapshot, use `history --config PATH --entry FILE`. Review paths before sharing the timeline.

## Compare two system prompts with a local model

If your agent's job is one text response to one user input, supply its real system prompt as `prompt.txt` and keep your original task and data. In this small example, a support desk routes tickets to a fixed set of teams:

```text
Route the incoming support request to Billing, Access or Device. Choose the team responsible for the underlying issue. Reply with only that exact team name.
```

Create `agent-lab.cases.json` before setup. The optional `allowedAnswers` list enforces a closed output vocabulary, so a new answer outside it can block adoption even where both versions got the case wrong. Without this field any string is valid output and is checked against the expected answer. For structured actions, use a dedicated grader.

```json
{
  "task": "Send each ticket to the right team.",
  "trials": 3,
  "allowedAnswers": ["Billing", "Access", "Device"],
  "cases": [
    {"id": "renewal", "input": "I was invoiced twice.", "expected": "Billing"},
    {"id": "reset", "input": "My password stopped working.", "expected": "Access"},
    {"id": "cable", "input": "The cable broke.", "expected": "Device"}
  ]
}
```

These examples are for development. For a real evaluation, have a separate curator add unseen cases with `"split": "final"` before the first run. Give related examples the same `group` (the default group is the case ID), and use fresh groups and inputs for the final split, with at least two independent final groups and two trials per case. The full dataset includes labels, so keep it outside version control and restrict access to the operator. Setup stores numbered inputs separately from labels, and only the original system prompt and decoded user input go to the model. The task describes the experiment and stays on the host.

```sh
agent-lab setup --entry prompt.txt --model qwen3 --skills --json
agent-lab doctor --config .agent-lab/setup/lab.json
# After reviewing the files and approving local inference
AGENT_LAB_TRUST_DIGEST=REVIEWED_DIGEST agent-lab run --variant base --split dev --json
agent-lab diagnose ID
agent-lab inspect ID --case renewal
```

Replace `ID` with `result.manifest.id`. `doctor` only reads files. Follow the [trust guide](trust.md) to replace `REVIEWED_DIGEST` with the digest for this configuration, and review the generated adapter and grader before calling `run`. Use a trusted [cloud-disabled Ollama server](https://docs.ollama.com/faq) with a locally installed chat model. Agent Lab never downloads the model. If you omit the model, the adapter picks the sole local GGUF model at run time or asks for a specific `settings.model`. Set `settings.port` in `.agent-lab/setup/lab.json` if the server uses a port other than 11434. Host runner preflight needs macOS sandbox-exec, or Linux with a running Docker daemon and the `node@sha256:a5f4366e834695d5f363b920c104953a535d3a9864d1bdf74566a0ebe01daee5` image.

Use the trace to identify one change. Edit `.agent-lab/setup/candidate.txt`, write a concrete `hypothesis` in the generated config and keep the same config path throughout. When there is no root `lab.json`, these commands default to the generated config:

```sh
agent-lab doctor --config .agent-lab/setup/lab.json
AGENT_LAB_TRUST_DIGEST=NEW_REVIEWED_DIGEST agent-lab iterate --split dev --max-attempts 18 --out dev.html
agent-lab history
```

Changing the hypothesis changes the digest, so use the newly reviewed value on later live commands for this config. The attempt limit covers both versions, so the example's 18 is three cases × three trials × two versions. Review the decision even on a nonzero exit. Development evidence alone can't promote a version: after a complete, eligible development run, use `agent-lab iterate --split final --out final.html` once, with the same candidate and fresh held-out groups. The runner locks the development candidate, and you should keep the original task and grading logic fixed. A local promotion updates the baseline for future iterations, so review the change before applying it to the application.

When a prompt run is ready to execute, the adapter [preloads the model with an empty chat request](https://docs.ollama.com/faq#how-can-i-preload-a-model-into-ollama-to-get-faster-response-times), which loads the weights once before either version is measured. It sends no example or system prompt, and setup and doctor skip it. A nonempty response, unexpected model digest, incompatible context or reported token usage stops the trial from starting. Preload time is reported separately, so elapsed-time comparisons measure the warmed model, though they can still vary with prompt caching and host load.

The supplied adapter uses [Ollama chat](https://docs.ollama.com/api/chat) on 127.0.0.1. It refuses redirects and reported remote models, pins the model digest and checks the active 8,192-token context, then requests 512 output tokens, temperature 0.2 and thinking off, so use a compatible model. The system prompt is limited to 6,500 UTF-8 bytes, and prompt and input together to 7,000 bytes. Input may have one final line break. Setup uses three trials by default for labeled prompts, and cache reads are included once in total input. Raw local request records stay private. An attachment reference confirms which input was sent, while the host checks the answer against your label. A benchmark on this wrapper applies only to this one-step task, so an application that uses tools, retrieval, different decoding settings or other models needs its own trusted adapter.

## Try your own function

To connect a function directly, use a standalone Node ES module with a default, `run` or `agent` export. It receives an input string and the shared task string, and returns a string or a promise that resolves to one. A structured return may include `{answer, usage, calls}` following the process schema in `agent-lab guide`. Send logs to stderr. The function runs in a fresh sandbox with Node built-ins but no project tree, credentials or network, so bundle any dependencies into a single module first. Use a reviewed provider adapter for networked applications.

Setup inspects static ES module imports and literal dynamic imports without resolving or executing them, and comments and strings don't select an SDK. If more than one SDK is present, specify `--framework`. `--framework standalone` opts out of SDK detection, but you still need to bundle dependencies. The check is advisory, and dynamic loading or native dependencies may require a custom adapter. If your project already provides esbuild, you can bundle an ESM or TypeScript function locally. Choose an unused output path, review the bundle for embedded secrets and keep it below the 1 MiB setup limit.

```sh
./node_modules/.bin/esbuild src/agent.ts --bundle --platform=node --format=esm --target=node24 --outfile=agent-bundle.mjs
agent-lab setup --name bundled --entry agent-bundle.mjs
agent-lab run --config .agent-lab/setups/bundled/lab.json --entry agent-bundle.mjs --variant base
```

To try an example, use an empty directory with the CLI on PATH. Here a tiny routing function wrongly drops a leading zero from an order number. Create `agent.mjs` with this content:

```js
export default function order(input) {
  const match = /order (\d+)/i.exec(input);
  return match ? String(Number(match[1])) : "unknown";
}
```

Before setup, create `agent-lab.cases.json` with known answers from the task requirements or existing tests. Keep these development examples free of secrets. IDs are optional, and inputs must be unique.

```json
{
  "task": "Return the order identifier exactly or unknown if absent.",
  "cases": [
    { "id": "normal", "input": "Review order 123", "expected": "123" },
    { "id": "leading", "input": "Review order 003", "expected": "003" },
    { "id": "absent", "input": "Order status?", "expected": "unknown" }
  ]
}
```

```sh
agent-lab setup --skills --json
agent-lab run --variant base --config .agent-lab/setup/lab.json
```

Inspect the generated adapter and grader before the run. On Linux, start Docker with `node@sha256:a5f4366e834695d5f363b920c104953a535d3a9864d1bdf74566a0ebe01daee5` available; macOS uses sandbox-exec. One case fails, so the baseline returns exit code 1. Pass the printed experiment ID to `agent-lab inspect ID --case leading`. Then, in `.agent-lab/setup/candidate.mjs`, replace `String(Number(match[1]))` with `match[1]` and set `hypothesis` in the generated config to explain the change. The candidate starts as an exact copy, and the paired preflight requires an actual edit.

```sh
agent-lab doctor --config .agent-lab/setup/lab.json
agent-lab iterate --config .agent-lab/setup/lab.json --split dev --json
agent-lab history --config .agent-lab/setup/lab.json
```

Expect two of three answers verified before the change and three after. The correct adoption decision is still to hold: this local test measures an output correction, no tokens were reported, and the evidence comes from development cases. You can still inspect the improvement and recover the original, and the application file stays unchanged.

## What the evidence means

The ESM adapter records each complete input as a numbered JSON string and passes the decoded string into the sandbox. Only the host grader sees the expected answer, and it checks exact equality, including whitespace. The evidence reference confirms the case input but makes no claim that a model saw or cited it. Usage is unknown unless the function reports it. This integration can't authorize promotion or establish a provider cost saving.

Without a cases file, setup makes an unscored probe from “Hello” with a null expectation, which only tests the connection. Run just the baseline until the probe is replaced (the baseline returns exit 2 for an unscored probe), then prepare `agent-lab.cases.json` and use `setup --name labeled-1` to start a labeled study.

In a manually maintained config, each input file holds `L0001 ` followed by a JSON string for ESM, or plain numbered lines for prompts, and each label file contains `{"expected": "the known correct answer"}`. Never substitute a model answer for ground truth. For side effects, the host adapter must also record what happened, because the generated grader checks answer text only. Use `agent-lab init --effects outbox` for a working [SQLite example and adapter contract](effects.md).

Setup reads at most 1 MiB per selected file and refuses symlinks in selected project paths. Keep `.agent-lab/` private. Shared reports and bundles may also contain case inputs and source diffs.

The example follows [LangSmith's approach to versioned evaluation datasets and splits](https://docs.langchain.com/langsmith/manage-datasets) and [Promptfoo's explicit test inputs and assertions](https://www.promptfoo.dev/docs/getting-started/). Agent Lab adds a local, inspectable sandbox wrapper and an independent check outside the target process.
