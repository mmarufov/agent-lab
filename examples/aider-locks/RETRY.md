# Retry a missing edit once

Aider can report a successful edit and still leave the file exactly as it started, so a successful command alone can't tell you whether the update happened. This task is a good place to try a bounded retry: it requires an edit, the reference can be shortened, and the target is a disposable file. Repeating a payment, message or other side effect would need different safeguards.

The design follows two practices from Anthropic's [agent workflow guide](https://www.anthropic.com/research/building-effective-agents) and [evaluation guide](https://www.anthropic.com/research/demystifying-evals-for-ai-agents): route with a simple rule, and check the actual state left behind. The rule and thresholds below are specific to this example.

1. Give the baseline the original lockfile. For the candidate, omit download records from large enough files with the [same filter as the original edit experiment](EDITING.md).
2. Read the bytes of `constraints.txt` independently, before and after the edit. If the reference changed, the response completed normally and the file didn't change, retry once with the full reference. Both calls use the same Aider release, task, model settings and seed, and the retry gets a clean directory, process, conversation and temporary home.
3. Grade the last file against the original lockfile. Any wrong edit counts as a failure, including one that changed a version to the wrong value. The retry decision never sees the expected answers, and neither a wrong modification nor an unchanged full-context response triggers another call.
4. Charge both generations and their setup time. Keep the first reply, both inputs and the actual file bytes in the trace, and verify the result independently.

## Reproduce the live run

Follow [the prerequisites](README.md#reproduce-the-controlled-comparison) through the tokenizer cache step only, and keep the local Ollama server running. In the second shell, use the same `example`, `work` and `py` variables and a fresh working directory each time.

```sh
cd "$work"
lock=$(shasum -a 256 "$example/edit-policy.py" | cut -d' ' -f1)
"$py" -B "$example/edit-config.py" retry-cases venv --retry --lock "$lock"
agent-lab doctor --config retry-cases/retry.json --split final
agent-lab pair --config retry-cases/retry.json --split final --json --jsonl > retry.json
```

This starts 48 live attempts, plus up to 18 more model calls for retries. The [12 projects](retry-sources.json) share no repository or file digest with the earlier 40. Nine have regular inputs and three are controls too small for compaction, and three tasks include a missing package. Each project gets two matched trials per version, with the same inputs and seed within each pair. The published case list is fine for reproduction, but reserve fresh projects to assess any future change.

Inspect the result even if the decision exits nonzero, and don't re-run a failed response. If the run is interrupted, resume it with `--resume BASE_RUN_ID` in the same directory.

```sh
base=$(node -p 'require("./retry.json").result.base.manifest.id')
candidate=$(node -p 'require("./retry.json").result.candidate.manifest.id')
agent-lab export "$base" "$candidate" --out retry-evidence
agent-lab verify-bundle retry-evidence
agent-lab report retry-evidence --out retry-report.html
"$py" -B "$example/edit-audit.py" retry-evidence
node "$example/edit-requests.mjs" retry-evidence
```

The Python check recomputes the required edits from TOML, validates each retry against the original and projected references, counts calls and recomputes totals. The Node check compares private requests and disk evidence for both calls, so run it where the data was recorded. It exits 1 if the adoption checks fail. Also inspect the dedicated server log for truncation or request errors.

The original bar was at least 25% fewer tokens overall and per verified edit, a positive lower bound of the exploratory 95% repository bootstrap interval on savings, no lost matched success, no new unsupported change, no collection or usage failures and at most 10% extra total elapsed time. A good result on these narrow tasks says little about unrelated coding work. If the sample has no retries, the comparison can't show how often the fallback recovers a failure.

## Use the retry evidence contract

The [trusted adapter](retry-adapter.mjs) shows two settled, single-call sessions with ordered attachments. To record a retry, add the optional `retry` field to the provider trace.

| Field | Expected value |
| --- | --- |
| `retry.reason` | `unchanged` |
| `retry.target` | File name present exactly once in both sets of attachments |
| `retry.first` | First session's attachments, event sequence, model answer, observed answer, calls and usage |
| `retry.lastUsage` | Second session's token counts |
| Outer `calls` and `usage` | Two calls and the component-wise sum of their usage |
| Outer `tools`, `events`, `providerAnswer` and `answer` | Last session only |

Before accepting the evidence, the runner validates the original no-op, matching file identities, the changed context, event order and token arithmetic. The verifier can only cite the final session, and the adapter keeps private raw records for checking what the provider saw. Each complete retry counts as one task outcome. A collection failure makes the result ineligible for promotion.
