# Turn local examples into development cases

Run the importer, `agent-lab cases`, from the project root on sanitized development data. It works offline: it reads no credentials, calls no model and never executes project code. By default it only previews, and the preview omits inputs, labels and replies. A coding agent can add `--json` to read `status`, `missing`, row provenance and the suggested next command.

## Import a labeled dataset

Save these two lines as `evals.jsonl`. Use labels reviewed by someone who knows the task.

```jsonl
{"id":"invoice","input":"I need a copy of my invoice","expected":"BILLING"}
{"id":"outage","inputs":{"question":"Login is down"},"reference_outputs":{"answer":"TECHNICAL"}}
```

```sh
agent-lab cases --json
agent-lab cases evals.jsonl --out agent-lab.cases.json
```

Read the generated file before running `agent-lab setup --skills`. Describe the actual task, check the labels and give near-duplicate examples the same `group`, so that each group is an independent task. Setup grades exact answers, so side effects such as calendar edits need a [host verifier](effects.md).

With no input path, the importer checks only `evals`, `examples`, `dataset` and `traces` with a `.json` or `.jsonl` extension in the project root. If several match, choose one explicitly. Nothing is overwritten. If you already have `agent-lab.cases.json`, write a separate file and merge the reviewed cases by hand before starting a new named setup.

## Turn failures into regression tests

```sh
agent-lab cases traces.jsonl --out agent-lab.cases.draft.json
```

A trace row such as `{"inputs":{"query":"Login is down"},"outputs":{"answer":"BILLING"}}` produces a draft with `expected: null`. The answer in a trace can be the very bug you're trying to prevent, so get the correct one from an independent source. After filling every null and checking the groups, run the importer again:

```sh
agent-lab cases agent-lab.cases.draft.json --out agent-lab.cases.json
```

You can also pass an exported development comparison directory, such as `agent-lab cases .agent-lab/setup/evidence --out review.json` after a paired `start`. Agent Lab verifies the bundle, restores each case's input and highlights rows where fewer trials were verified. If your adapter encoded structured data, check the restored inputs. No answers, raw tools or scores become references, so every bundle row needs a fresh label.

Exit 0 means every row has an explicit reference. Exit 2 with `draft` means labels need review, even when the draft was written, and exit 2 with `discovery` means you need to select a file. Errors also exit 2, so inspect them separately. The importer refuses to save incomplete cases as `agent-lab.cases.json`. Keep the JSON preview with your private records for the source SHA-256, one-based row provenance and any `regressionRows`. A digest identifies bytes, but it can't establish that a reference is correct.

## Supported data

- JSONL takes one row per nonblank line. JSON takes a row, an array, or an object with one array named `cases`, `examples` or `rows`, and that object can set `task`, `trials` and `allowedAnswers`. SDK projects can also keep `requiredTools` with 1–32 unique tool names.
- Inputs go in `input` or `inputs`, as a string or a single text field named `text`, `query`, `question`, `input` or `prompt`. A `messages` array can hold one user message and an optional assistant reply. Map multi-turn conversations and structured inputs explicitly.
- References go in `expected` or `reference_outputs`, as a string or a single field named `output`, `answer`, `text` or `label`. Top-level `output`, `outputs`, scores and assistant messages are ignored. If a curated export keeps its references in `outputs`, verify them first and rename the field yourself. This supports simple exports that follow [LangSmith’s dataset and split workflow](https://docs.langchain.com/langsmith/manage-datasets) and [Braintrust’s input and expected fields](https://docs.braintrust.dev/annotate).
- Optional `id` and `group` use 1–80 letters, digits, underscores or hyphens, starting with a letter or digit. Otherwise the ID derives from the exact input and the group defaults to the ID. Duplicate inputs and IDs that differ only in case fail. Use `trials` for repeated measurements.
- Everything imported is development data. Rows, their enclosing object and their metadata may mark `split`, `splits`, `dataset_split` or `dataset_splits` as dev, development, train or training. Any other split, or a case marked hidden or held-out, fails the whole import. Unmarked data counts as development data, so keep private final examples out of these files.
- Use simple relative paths in existing project directories, with no hidden components, spaces or symlinks. The only hidden input locations allowed are `.agent-lab/setup/evidence` and `.agent-lab/setups/NAME/evidence`. UTF-8 files and generated JSON are limited to 1 MiB and 1,000 cases, and verified bundles have their own size checks. Check for personal data and secrets before import, because heuristic credential checks can't catch everything. Output files are owner-only but may still be tracked by Git.
