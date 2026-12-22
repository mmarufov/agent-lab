# Giving Aider a smaller lockfile

We tested whether the [released Aider 0.86.2 CLI](https://pypi.org/project/aider-chat/0.86.2/) still gets dependency versions right from a smaller copy of a real, pinned public lockfile. The change was an optional input filter that omits package distribution URLs, sizes and checksums after a TOML parser confirms the rest of the data is intact. The project lockfile and installed Aider code stayed unchanged.

The original filter lost verified edits. A follow-up with a conditional full-context retry cleared the efficiency threshold on a fresh sample. The evidence applies to these small pin updates and doesn't establish that Aider should change its default context handling. No study measured dollar costs.

## Follow-up on 12 fresh repositories

The [retry workflow](../../examples/aider-locks/RETRY.md) offers the compact context first. If the input was shortened and a required edit leaves the target unchanged, it opens a clean Aider session with the original file and charges both requests to the same task. A real development control recovered one missed edit this way for 14,120 tokens, against 12,329 with full context from the start.

The locked comparison used 12 new repositories with two paired trials each, local Qwen3 8B and generated three-pin targets. The independent TOML grader checked the exact bytes saved to disk.

| Fresh comparison | Full reference | Filter with conditional retry |
| --- | ---: | ---: |
| Correct files | 22/24 | 24/24 |
| Model calls | 24 | 24 |
| Total tokens | 173,058 | 42,746 |
| Tokens per correct file | 7,866 | 1,781 |
| Sum of trial times | 288.861 s | 113.613 s |

Total tokens fell 75.3% and tokens per correct file fell 77.4% (exploratory 95% repository bootstrap interval of 64.0–85.4%). Both extra correct files came from one repository, and the interval for the accuracy difference includes zero. No fresh task triggered a retry, so the live development control is the only evidence of recovery. The original and follow-up experiments used different repositories, so together they can't isolate the effect of adding a retry. A deterministic TOML script could also handle this narrow task.

The experiment's adapter, candidate, data and grader stayed fixed, but shared runner and trace validation code changed during the study. A separately installed CLI recomputed the outcome from the original records. Its decision applied only to the saved comparison: it didn't deploy a change or move a version.

## Original file editing experiment

On each attempt, Aider received a real, unnumbered uv.lock and a generated constraints.txt with three placeholder versions. It had to update the pins, leave missing packages alone, keep the header and line order, and change no other file. The trusted host read the resulting file after Aider exited, and the [independent audit](../../examples/aider-locks/edit-audit.py) parsed the original TOML again.

| Held-out edit metric | Full reference | Smaller reference above the size threshold |
| --- | ---: | ---: |
| Verified files | 45/48 | 42/48 |
| Files left unchanged | 3 | 6 |
| Incorrect modifications | 0 | 0 |
| Model calls | 48 | 48 |
| Total tokens | 365,447 | 89,956 |
| Tokens per verified edit | 8,121 | 2,142 |
| Total elapsed time | 704.0 s | 285.1 s |

The filter reduced total tokens by 75.4% and total time by 59.5% on this machine. Tokens per verified file fell 73.6% (95% interval 61.2%–81.8%), or 72.6% with the largest input excluded. On correctness there were 45 ties, three losses and no wins.

### What went wrong

Aider printed `Applied edit to constraints.txt` in all 96 sessions, including the nine where the file didn't change. All three losses were on [semana_devops_python](https://github.com/rochacbruno/semana_devops_python/blob/3b8cfdcb83aee956e3afe3a7b9b2ed4cc4bda203/uv.lock). The full reference led to the correct changes in every trial. The smaller reference kept all three relevant fields, yet the model returned the old file every time.

| Dependency | Initial pin | Full reference result | Smaller reference result |
| --- | --- | --- | --- |
| click | 0.0.0 | 8.2.1 | 0.0.0 |
| starlette | 0.0.0 | 0.46.2 | 0.0.0 |
| h11 | 0.0.0 | 0.16.0 | 0.0.0 |

Both versions also left the file unchanged in all three trials on another project. The grader scores the file and gives no credit for the assistant's explanation, so a no-op is a failed task. Some of the explanations for no-ops were wrong.

The [policy](../../examples/aider-locks/edit-policy.py) leaves files under 5,000 bytes unchanged. That threshold came from an earlier unscored edit check, where filtering every file lost one of eight edits on a small file. With the threshold, development passed 8/8 in both versions, and all four held-out short files passed all three trials in both versions with identical token totals.

### An exploratory recovery calculation

After scoring, we simulated retrying with full context only when the input had been shortened and the file hadn't changed, a rule based on observable file bytes. For each of the six triggers, we charged the first attempt and used the recorded baseline answer and cost for the same task and seed. The replay gave 45/48 verified edits, 54 model calls and 146,821 tokens, 59.8% below baseline. It reuses observations from the same evaluation, so it doesn't validate a live retry policy, and the original decision stands.

[Reproduce the file-edit experiment](../../examples/aider-locks/EDITING.md) · [16 pinned public snapshots](../../examples/aider-locks/edit-sources.json)

## Earlier Ask comparison

This study asked [Aider Ask](https://aider.chat/docs/usage/modes.html) for three exact versions or JSON nulls as a bare array, using a different set of repositories and a numbered read-only reference. With the requested names only in the attachment, both versions scored 0/8 on the first development question. We kept those runs, put the names directly in the user question for both versions and measured development again, and both passed 8/8 before the held-out test.

| Held-out Ask metric | Full reference | Smaller reference on all sizes |
| --- | ---: | ---: |
| Verified answers | 45/48 | 41/48 |
| Total tokens | 306,390 | 50,821 |
| Tokens per verified answer | 6,809 | 1,240 |
| Total elapsed time | 501.5 s | 161.9 s |

Tokens per verified answer fell 81.8% (95% interval 74.7%–86.0%). The four matched losses, on two small files, were correct values wrapped in Markdown fences, which is invalid for a consumer that expects bare JSON. Both versions guessed a version for a missing dependency on one repository in every repeat. No grade was changed after review.

[Reproduce the Ask experiment](../../examples/aider-locks/README.md) · [Public snapshots and development split](../../examples/aider-locks/sources.json)

## Conditions and limits

The editing and Ask comparisons each used 16 held-out repositories with three paired trials per repository (48 fresh sessions per version), including four short files and four missing-dependency controls. The two evaluation sets and the eight development projects share no repositories or content. Cases were sampled from public GitHub search results by eligibility and size, so they represent this narrow workflow, not a random sample of Aider users.

Local Ollama 0.40.16 served Qwen3 8B with 32,768 context, thinking disabled, temperature 0.2 and a matched seed within each pair. The completion limit was 256 tokens for Ask and 1,024 for editing. Host audits matched all requests outside the reference file, checked all 192 completions and found no input truncation. Reported token totals include failed calls and cache reads exactly once. Elapsed times cover preparation, Aider startup and inference but not grading, and depend on local hardware, cache state and machine load.

To be adopted, a change needed at least 25% savings in total tokens and tokens per verified result, a positive lower bound for savings, no new unsupported changes, at most 10% extra time and not a single lost verified pair. The exploratory bootstrap intervals keep repeated trials grouped by repository, with 5,000 draws in the independent Python check and 2,000 in the CLI.

| Study | Comparison | SHA-256 of exported comparison.json |
| --- | --- | --- |
| Editing | `cmp-ee26cd8ab0f9a526a82f6416` | `e27a335a198059b9b58c4e65552bb0c380fd79487f1d9533817b7cff3d22afba` |
| Ask | `cmp-166e8bda4b4851833f64445e` | `66cc15b381aa37d5fa7827a0d6c1256653de8a01f9f36fd3a8842905a6f35121` |
