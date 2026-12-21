# Connect a local agent

Use `agent-lab install` for recipes alone. For [supported JavaScript SDKs](frameworks.md), use `--model` with a local model and check the integration constraints. To connect an entry and install the skills together, run `agent-lab setup --skills` from the root of the project, using Node 24. No account, browser login or server is needed. The command inspects a short list of known paths. It never executes project code, installs dependencies, contacts a model or reads environment files.

- If `lab.json` or `.agent-lab/setup/lab.json` already exists, setup preserves it and suggests the next command. Review any adapter and verifier yourself before running them. They are executable host code.
- If exactly one of `agent.mjs`, `src/agent.mjs` and `prompt.txt` exists, setup copies it and generates an experiment. You can choose a different project-relative ESM file or system prompt using `--entry`. Existing setups take precedence and cannot be overwritten.
- Otherwise setup returns discovery hints. The JSON result has `status: "discovery"` and `config: null`. Known dependencies signal what might be installed. A framework presence check does not establish a working integration.

The optional `--skills` flag writes the same recipe to [Codex's project skill directory](https://learn.chatgpt.com/docs/build-skills) and [Claude Code's project skill directory](https://code.claude.com/docs/en/skills). Identical copies are reused. Local edits are preserved. Omit this flag if you only want to connect the agent.

## Keep experiments separate as the project changes

Use one spelling per group across all rows. For example, `Billing` and `billing` conflict. Setup stages new files in a private directory and publishes the snapshot once all files are written. Correct invalid case data and repeat the same command.

If an entry begins with a dash, pass it as `--entry=-agent.mjs`. Saved private follow-up commands can include its project-relative name. Agent Lab verifies this name against the setup fingerprint before displaying it. To regenerate history for an older custom snapshot, use `history --config PATH --entry FILE`. A saved hint never gives permission to read a project file.

Setup copies your entry point and examples once. Edit the saved candidate to test a change. Running setup again checks the source and dataset fingerprints people supplied at setup. Changes to a source file, changes to cases, or adding cases after a probe return exit 2 with `result.origin.stale`. The saved configuration stays intact. For entries other than `agent.mjs`, `src/agent.mjs` or `prompt.txt`, repeat the original `--entry FILE` on setup, doctor, run, pair and iterate. Always identify the original file explicitly when creating a fresh named snapshot. The receipt stores a digest of the path. The CLI never follows paths supplied by an untrusted receipt. A baseline-only `start` records the relative entry name privately for the next command in `history`. The CLI validates it against the path digest before showing it. Review paths before sharing the timeline.

To evaluate updated files in the same project, prepare `agent-lab.cases.json` and choose an unused name. For example, after adding labels to a standalone function project, run the following.

```sh
agent-lab setup --name labeled-1 --entry agent.mjs
agent-lab run --variant base --config .agent-lab/setups/labeled-1/lab.json
```

Use the returned `result.config` as `--config FILE` on each subsequent run, iteration, history or restore for that study. Named setups have their own version history. The default project is unchanged. Names contain up to 80 letters, digits, underscores or hyphens, beginning with a letter or digit. For a different prompt add `--entry prompt.txt --model MODEL`. Rerunning a name preserves all prior files. Within a study you can append development controls directly to the saved configuration. Retain all earlier controls unchanged and keep held-out groups separate.

## Compare two system prompts with a local model

For an agent whose job is one text response to one user input, supply its real system prompt as `prompt.txt`. Keep your original task and data. Here is a small example for a support desk that routes tickets to a fixed set of teams.

```text
Route the incoming support request to Billing, Access or Device. Choose the team responsible for the underlying issue. Reply with only that exact team name.
```

Create `agent-lab.cases.json` before setup. The optional `allowedAnswers` list enforces a closed output vocabulary. A new invalid label can block adoption even where both agents got the answer wrong. Without this field the output contract is any string, checked against the expected answer. For structured actions, use a dedicated grader.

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

These examples are for development. For a real evaluation, have a separate curator add unseen cases with `"split": "final"` before the first run. Give related examples the same `group`, and use fresh groups and inputs for the final split. The default group is the case ID. Use at least two independent final groups and two trials per case. The full dataset includes labels, so keep it outside version control and restrict access to the operator. Setup copies the cases once. It separates numbered inputs from labels, and only the original system prompt and decoded user input go to the model. The task describes the experiment and stays on the host.

```sh
agent-lab setup --entry prompt.txt --model qwen3 --skills --json
agent-lab doctor --config .agent-lab/setup/lab.json
# After reviewing the files and approving local inference
AGENT_LAB_TRUST_DIGEST=REVIEWED_DIGEST agent-lab run --variant base --split dev --json
agent-lab diagnose ID
agent-lab inspect ID --case renewal
```

Replace `ID` with `result.manifest.id`. `doctor` only reads files. Follow the [trust guide](trust.md) to replace `REVIEWED_DIGEST` with the digest for this configuration. When the model is omitted, the adapter at execution time selects the sole local GGUF model or requests a specific `settings.model`. Use a trusted [cloud-disabled Ollama server](https://docs.ollama.com/faq) with a locally installed chat model. Set `settings.port` in `.agent-lab/setup/lab.json` if the server uses a different port from 11434. Review the generated adapter and grader before calling `run`. Agent Lab never downloads the model. Host runner preflight needs macOS sandbox-exec or Linux with a running Docker daemon and the `node@sha256:a5f4366e834695d5f363b920c104953a535d3a9864d1bdf74566a0ebe01daee5` image.

Use the trace to identify one change. Edit `.agent-lab/setup/candidate.txt` and write a concrete `hypothesis` in the generated config. Keep the same config path throughout. These commands default to the generated config when there is no root `lab.json`.

```sh
agent-lab doctor --config .agent-lab/setup/lab.json
AGENT_LAB_TRUST_DIGEST=NEW_REVIEWED_DIGEST agent-lab iterate --split dev --max-attempts 18 --out dev.html
agent-lab history
```

Changing the hypothesis changes the digest. Use the newly reviewed value on subsequent live commands for this config. The limit covers both variants. The example above has three prompts × three repeated trials × two variants. Review the decision even on a nonzero exit. Development evidence alone cannot promote a version. After a complete, eligible development run, use `agent-lab iterate --split final --out final.html` once with the same candidate and fresh held-out groups. The runner locks the development candidate. Keep the original task and grading logic fixed. A local promotion updates the baseline for future iterations. Review the change before applying it to the application.

When a prompt run is ready to execute, the adapter [preloads the model with an empty chat request](https://docs.ollama.com/faq#how-can-i-preload-a-model-into-ollama-to-get-faster-response-times). This loads weights once before measuring either arm. It sends no example or system prompt. Setup and doctor skip preloading. A nonempty response, unexpected model digest, incompatible context or reported token usage prevents the trial from starting. Preload time is reported separately. Elapsed comparisons measure the warmed model. They can still vary with prompt caching and host load.

The supplied adapter uses [Ollama chat](https://docs.ollama.com/api/chat) on 127.0.0.1, refuses redirects and reported remote models, pins the model digest, and checks the active 8,192-token context. It requests 512 output tokens, temperature 0.2 and thinking off. Use a compatible model. The system prompt is limited to 6,500 UTF-8 bytes, with at most 7,000 bytes for prompt and input together. Input may have one final line break. Setup uses three trials by default for labeled prompts. Cache reads are included once in total input. Raw local request records stay private. An attachment reference confirms which input was sent, while the host checks the answer against the user's label. A benchmark on this wrapper applies to this one-step task. An application that uses tools, retrieval, different decoding settings or other models needs its own trusted adapter.

## Try your own function

For the direct connection, use a standalone Node ES module with a default, `run` or `agent` export. It receives an input string and the shared task string, and returns a string or a promise resolving to a string. A structured return may include `{answer, usage, calls}` following the process schema in `agent-lab guide`. Send logs to stderr. The worker runs in a fresh sandbox with Node built-ins, no project tree, credentials or network. Bundle any dependencies into a single module first. Use a reviewed provider adapter for networked applications.

Setup inspects static ES module imports and literal dynamic imports without resolving or executing them. Comments and strings do not select an SDK. If more than one SDK is present, specify `--framework`. Use `--framework standalone` to opt out of SDK detection. You still need to bundle dependencies. This is an advisory check. Dynamic loading and native dependencies may require a custom adapter. If your project already provides esbuild, you can bundle an ESM or TypeScript function locally. Choose an unused output path. Review the bundle for embedded secrets and keep it below the 1 MiB setup limit.

```sh
./node_modules/.bin/esbuild src/agent.ts --bundle --platform=node --format=esm --target=node24 --outfile=agent-bundle.mjs
agent-lab setup --name bundled --entry agent-bundle.mjs
agent-lab run --config .agent-lab/setups/bundled/lab.json --entry agent-bundle.mjs --variant base
```

Try the following example in an empty directory with the CLI on PATH. A tiny routing function drops a leading zero from an order number. Create `agent.mjs` with this content.

```js
export default function order(input) {
  const match = /order (\d+)/i.exec(input);
  return match ? String(Number(match[1])) : "unknown";
}
```

Create `agent-lab.cases.json` before setup, using known answers from the task requirements or existing tests. Keep these development examples free of secrets. IDs are optional and inputs must be unique.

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

Inspect the generated adapter and grader before the run. On Linux, start Docker with `node@sha256:a5f4366e834695d5f363b920c104953a535d3a9864d1bdf74566a0ebe01daee5` available. macOS uses sandbox-exec. The example has one failed case, so the baseline returns exit code 1. Use the printed experiment ID in `agent-lab inspect ID --case leading`. In `.agent-lab/setup/candidate.mjs`, replace `String(Number(match[1]))` with `match[1]`. Set `hypothesis` in the generated config to explain the change. The default candidate starts as an exact copy. The paired preflight requires an actual edit.

```sh
agent-lab doctor --config .agent-lab/setup/lab.json
agent-lab iterate --config .agent-lab/setup/lab.json --split dev --json
agent-lab history --config .agent-lab/setup/lab.json
```

Expect two of three answers verified before the change and three after. The correct decision for adoption is to hold. This local test measures an output correction. No tokens were reported, and the evidence comes from development cases. You can still inspect the improvement and recover the original. The application file stays unchanged.

## What the evidence means

The ESM adapter records each complete input as a numbered JSON string and passes the decoded string into the sandbox. Only the host grader sees the expected answer. It checks exact equality including whitespace. The evidence reference confirms the case input, with no claim that a model saw or cited it. Usage is unknown unless the function reports it. This integration cannot authorize promotion or establish a provider cost saving.

Without a cases file, setup makes an **unscored probe** using “Hello” and a null expectation. This tests the connection. Run the baseline only until the probe is replaced. The baseline returns exit 2 for an unscored probe. Prepare `agent-lab.cases.json` and use `setup --name labeled-1` to start a labeled study. In a manually maintained config, each input file uses `L0001 ` followed by a JSON string for ESM, or plain numbered lines for prompts. Each label file contains `{"expected": "the known correct answer"}`. Never substitute a model answer for ground truth. For side effects, the host adapter must also record what happened. The generated grader checks answer text only. Use `agent-lab init --effects outbox` for a working [SQLite example and adapter contract](effects.md).

Setup reads at most 1 MiB per selected file and refuses symlinks in selected project paths. Keep `.agent-lab/` private. Shared reports and bundles may contain case inputs and source diffs.

The example follows [LangSmith's approach to versioned evaluation datasets and splits](https://docs.langchain.com/langsmith/manage-datasets) and [Promptfoo's explicit test inputs and assertions](https://www.promptfoo.dev/docs/getting-started/). Agent Lab adds a local, inspectable sandbox wrapper and an independent check outside the target process.
