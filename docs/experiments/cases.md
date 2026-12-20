# Turn local examples into development cases

Start in the project root with **sanitized development data**. The importer runs offline, reads no credentials, invokes no model and never executes project code. It previews by default. A coding agent can use the same commands with `--json` to check `status`, `missing`, row provenance and the suggested next command. The preview omits inputs, labels and replies.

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

Read the generated file before running `agent-lab setup --skills`. Describe the actual task, check labels and give near-duplicate examples the same `group`. Each distinct group should represent an independent task. Setup grades exact answers. Side effects such as calendar edits need a [host verifier](effects.md).

With no input path, discovery checks only `evals`, `examples`, `dataset` and `traces` in the project root with `.json` or `.jsonl` extensions. If several match, choose one explicitly. Nothing is overwritten. With an existing workload, write a separate file and merge reviewed cases manually before starting a new named setup.

## Turn failures into regression tests

```sh
agent-lab cases traces.jsonl --out agent-lab.cases.draft.json
```

For example, `{"inputs":{"query":"Login is down"},"outputs":{"answer":"BILLING"}}` produces a draft with `expected: null`. An answer in a trace can be the very bug you are trying to prevent. Obtain the correct answer from an independent source. After filling every null and checking groups, run the importer again.

```sh
agent-lab cases agent-lab.cases.draft.json --out agent-lab.cases.json
```

You can also pass an exported development comparison directory, such as `agent-lab cases .agent-lab/setup/evidence --out review.json` after a paired `start`. Agent Lab verifies the bundle, restores one input per task and highlights rows where fewer trials were verified. Check the input representation if your adapter encoded structured data. All bundle rows need fresh labels. No answers, raw tools or scores become references.

Exit 0 means every row has an explicit reference. Exit 2 with `draft` means labels need review, even when the draft was successfully written. Exit 2 with `discovery` means select a file. Inspect any error separately. The importer refuses to save incomplete cases as `agent-lab.cases.json`. Keep the JSON preview with your private records for the source SHA-256, one-based row provenance and any `regressionRows`. A digest identifies bytes. It cannot establish that a reference is correct.

## Supported data

- JSONL accepts one row per nonblank line. JSON accepts a row, an array or an object with one array named `cases`, `examples` or `rows`. The enclosing object can set `task`, `trials` and `allowedAnswers`. SDK projects can also preserve `requiredTools` with 1–32 unique tool names.
- Use `input` or `inputs` containing a string or a single text field named `text`, `query`, `question`, `input` or `prompt`. A `messages` array can contain one user message and an optional assistant reply. Map multi-turn conversations or structured inputs explicitly.
- Use `expected` or `reference_outputs` containing a string or a single field named `output`, `answer`, `text` or `label`. Top-level `output`, `outputs`, scores and assistant messages are ignored. For a curated export with `outputs`, verify the references first and explicitly rename the field. This supports simple exports following [LangSmith’s dataset and split workflow](https://docs.langchain.com/langsmith/manage-datasets) and [Braintrust’s input and expected fields](https://docs.braintrust.dev/annotate).
- Optional `id` and `group` use 1–80 letters, digits, underscores or hyphens, beginning with a letter or digit. Otherwise IDs derive from the exact input and each group defaults to its ID. Duplicate inputs and case-insensitive duplicate IDs fail. Use `trials` for repeated measurements.
- All output is development data. Source rows, envelopes and their metadata may mark `split`, `splits`, `dataset_split` or `dataset_splits` as dev, development, train or training. Other splits and marked hidden or held-out cases fail the whole import. Unmarked data is assumed to be for development. Keep private final examples outside these files.
- Use existing project directories with simple relative paths, no hidden components, spaces or symlinks. The two supported hidden input locations are `.agent-lab/setup/evidence` and `.agent-lab/setups/NAME/evidence`. UTF-8 files and generated JSON are limited to 1 MiB and 1,000 cases. Verified bundles have their own size checks. Check for personal data and secrets before import. Heuristic credential checks cannot catch everything. Output files are private to the owner but may still be tracked by Git.
