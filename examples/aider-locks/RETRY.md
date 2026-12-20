# Retry a missing edit once

Aider can apply the exact bytes it started with. A successful command alone cannot tell you whether the requested update happened. Here the task requires an edit, the reference can be shortened, and the target is a disposable file. This is a good place to try a bounded retry. Repeating a payment, message, or other side effect would need different safeguards.

This study follows two practices from Anthropic's [agent workflow guide](https://www.anthropic.com/research/building-effective-agents) and [evaluation guide](https://www.anthropic.com/research/demystifying-evals-for-ai-agents). Use a simple rule for routing and check the actual state left behind. The rule and thresholds below are specific to this example.

1. Supply the original lockfile for the baseline. For the candidate, omit download records from sufficiently large files using the [same filter as the original edit experiment](EDITING.md).
2. Independently read the bytes of `constraints.txt` before and after the edit. If the reference changed, the response completed normally and the file did not change, retry once with the full reference. Both calls use the same Aider release, task, model settings and seed. The retry uses a clean directory, process, conversation and temporary home.
3. Grade the last file against the original lockfile. Any wrong edit counts as a failure, including an edit that changed a version to the wrong value. The retry decision has no access to expected answers. Neither a wrong modification nor an unchanged full-context response triggers further calls.
4. Charge both generations and their setup time. Preserve the first reply, both inputs and actual file bytes in the trace. Verify the result independently.

## Reproduce the live run

Follow [the prerequisites](README.md#reproduce-the-controlled-comparison) through the tokenizer cache step only. Keep the local Ollama server running. From the second shell, use the same `example`, `work` and `py` variables. Use a fresh working directory each time.

```sh
cd "$work"
lock=$(shasum -a 256 "$example/edit-policy.py" | cut -d' ' -f1)
"$py" -B "$example/edit-config.py" retry-cases venv --retry --lock "$lock"
agent-lab doctor --config retry-cases/retry.json --split final
agent-lab pair --config retry-cases/retry.json --split final --json --jsonl > retry.json
```

This starts 48 live attempts and up to 18 more model calls for retries. The [12 projects](retry-sources.json) were disjoint by repository and file digest from the earlier 40. Nine have regular inputs and three are controls too small for compaction. Three tasks include a missing package. Each project has two matched trials per arm, with the same inputs and seed within each pair. Today's published case list is suitable for reproduction. Reserve fresh projects to assess any future change.

Inspect the result even if the decision exits nonzero. Do not re-run a failed response. If interrupted, resume with `--resume BASE_RUN_ID` in the same directory.

```sh
base=$(node -p 'require("./retry.json").result.base.manifest.id')
candidate=$(node -p 'require("./retry.json").result.candidate.manifest.id')
agent-lab export "$base" "$candidate" --out retry-evidence
agent-lab verify-bundle retry-evidence
agent-lab report retry-evidence --out retry-report.html
"$py" -B "$example/edit-audit.py" retry-evidence
node "$example/edit-requests.mjs" retry-evidence
```

The Python check recomputes the required edits from TOML. It validates each retry against the original and projected references, counts calls and recomputes totals. The Node check compares private requests and disk evidence for both calls, so run it where the data was recorded. It exits 1 if adoption checks fail. Also inspect the dedicated server log for truncation or request errors.

The original bar was at least 25% fewer tokens overall and per verified edit, a positive lower bound of the exploratory 95% repository bootstrap interval on savings, no lost matched success, no new unsupported change, no collection or usage failures and at most 10% extra total elapsed time. A favorable result on these narrow tasks says little about unrelated coding work. When the sample has no retries, the comparison cannot establish how often the fallback recovers a failure.

## Use the retry evidence contract

The [trusted adapter](retry-adapter.mjs) demonstrates two settled, single-call sessions with ordered attachments. For a retry, include an optional `retry` field on the provider trace.

| Field | Expected value |
| --- | --- |
| `retry.reason` | `unchanged` |
| `retry.target` | File name present exactly once in both sets of attachments |
| `retry.first` | First session's attachments, event sequence, model answer, observed answer, calls and usage |
| `retry.lastUsage` | Second session's token counts |
| Outer `calls` and `usage` | Two calls and the component-wise sum of their usage |
| Outer `tools`, `events`, `providerAnswer` and `answer` | Last session only |

The runner validates the original no-op, matching file identities, changed context, event order and token arithmetic before accepting evidence. The verifier can only cite the final session. The adapter retains private raw records for checking what the provider saw. Each complete retry counts as one task outcome. A collection failure leaves the result ineligible for promotion.
