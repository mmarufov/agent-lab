# Did a smaller lockfile help Aider?

**The original filter lost verified edits.** A follow-up with a conditional full-context retry cleared the efficiency threshold on a fresh sample. The evidence applies to these small pin updates. It does not establish that Aider should change its default context handling.

We used the [released Aider 0.86.2 CLI](https://pypi.org/project/aider-chat/0.86.2/) on real, pinned public lockfiles. The change was an optional input filter. It omitted package distribution URLs, sizes and checksums after confirming with a TOML parser that the rest of the data stayed intact. The project lockfile and installed Aider code stayed unchanged.

## Follow-up on 12 fresh repositories

The [retry workflow](../../examples/aider-locks/RETRY.md) first offers the compact context. When a required edit leaves the target unchanged and the input was shortened, it opens a clean Aider session with the original file. It charges both requests to the same task. A real development control recovered one missed edit this way at 14,120 tokens versus 12,329 using full context from the start.

The locked comparison used 12 new repositories, two paired trials each and local Qwen3 8B. These were generated three-pin targets on public, pinned lockfiles. The independent TOML grader checked the exact bytes saved to disk.

| Fresh comparison | Full reference | Filter with conditional retry |
| --- | ---: | ---: |
| Correct files | 22/24 | 24/24 |
| Model calls | 24 | 24 |
| Total tokens | 173,058 | 42,746 |
| Tokens per correct file | 7,866 | 1,781 |
| Sum of trial times | 288.861 s | 113.613 s |

Total usage fell 75.3%. Tokens per correct edit fell 77.4% (exploratory 95% repository bootstrap interval of 64.0–85.4%). Both gains came from one repository. The interval for the accuracy difference includes zero. No fresh task triggered a retry, so the live control is the only evidence of recovery. These experiments use different repositories and cannot isolate the effect of adding a retry. A deterministic TOML script could also handle this narrow task. No provider bills were measured.

The experiment-specific adapter, candidate, data and grader stayed fixed. Shared runner and trace validation source changed during the study. A separately installed CLI recomputed the outcome from the original records. The standalone decision applied to the saved comparison only. It did not deploy a change or move a version.

## Original file editing experiment

On each attempt, Aider received a real unnumbered uv.lock and a generated constraints.txt with three placeholder versions. It had to update the pins, leave missing packages alone, keep the header and line order, and change no other file. The trusted host read the resulting file after Aider exited. The [independent audit](../../examples/aider-locks/edit-audit.py) parsed the original TOML again.

| Held-out edit metric | Full reference | Smaller reference above the size threshold |
| --- | ---: | ---: |
| Verified files | 45/48 | 42/48 |
| Files left unchanged | 3 | 6 |
| Incorrect modifications | 0 | 0 |
| Model calls | 48 | 48 |
| Total tokens | 365,447 | 89,956 |
| Tokens per verified edit | 8,121 | 2,142 |
| Total elapsed time | 704.0 s | 285.1 s |

The filter reduced total tokens by **75.4%** and total time by **59.5%** on this machine. Tokens per verified file fell **73.6%** with an exploratory 95% repository bootstrap interval of 61.2%–81.8%. Excluding the largest input left 72.6% savings per verified file. There were 45 ties, three losses and no wins on correctness. The losses came from three trials on the same project.

### What went wrong

Aider printed `Applied edit to constraints.txt` in **all 96 sessions**, including nine where the file did not change. On [semana_devops_python](https://github.com/rochacbruno/semana_devops_python/blob/3b8cfdcb83aee956e3afe3a7b9b2ed4cc4bda203/uv.lock), the full reference led to the correct changes three times. The smaller reference retained all three relevant fields, yet the model returned the old file every time.

| Dependency | Initial pin | Full reference result | Smaller reference result |
| --- | --- | --- | --- |
| click | 0.0.0 | 8.2.1 | 0.0.0 |
| starlette | 0.0.0 | 0.46.2 | 0.0.0 |
| h11 | 0.0.0 | 0.16.0 | 0.0.0 |

Both versions left the file unchanged in the three trials on another project. The grader treats a no-op as a failed task. It evaluates the file and does not assign credit for the assistant's explanation. Some explanations for no-ops were incorrect.

The [policy](../../examples/aider-locks/edit-policy.py) leaves files under 5,000 bytes unchanged. It came from an earlier unscored edit check where filtering every file lost one of eight edits on a small file. With the threshold, development passed 8/8 in both arms. All four held-out short files passed all three trials in both arms with identical token totals.

### An exploratory recovery calculation

After scoring, we simulated retrying with full context only when the input had been shortened and the file had not changed. This rule uses observable file bytes. For each of the six triggers, we charged the first attempt and used the recorded baseline answer and cost for the same task and seed. This gave **45/48** verified edits, 54 model calls and **146,821 tokens** in the replay, 59.8% below baseline. It reuses observations from the same evaluation. No live retry policy has been validated. The original decision stands.

[Reproduce the file-edit experiment](../../examples/aider-locks/EDITING.md) · [16 pinned public snapshots](../../examples/aider-locks/edit-sources.json)

## Earlier Ask comparison

This separate study used [Aider Ask](https://aider.chat/docs/usage/modes.html) to return three exact versions or JSON nulls as a bare array. It used a different set of repositories and a numbered read-only reference. On the initial development question, both versions scored 0/8 when the requested names appeared only in the attachment. We kept those runs, put the names directly in the user question in both arms and measured again on development projects. Both passed 8/8 before the held-out test.

| Held-out Ask metric | Full reference | Smaller reference on all sizes |
| --- | ---: | ---: |
| Verified answers | 45/48 | 41/48 |
| Total tokens | 306,390 | 50,821 |
| Tokens per verified answer | 6,809 | 1,240 |
| Total elapsed time | 501.5 s | 161.9 s |

The 81.8% reduction in tokens per verified answer had an exploratory 95% interval of 74.7%–86.0%. Four matched losses on two small files were correct values wrapped in Markdown fences, invalid for a consumer expecting bare JSON. Both arms guessed a version for a missing dependency on one repository in every repeat. No grade was changed after review.

[Reproduce the Ask experiment](../../examples/aider-locks/README.md) · [Public snapshots and development split](../../examples/aider-locks/sources.json)

## Conditions and limits

Each held-out comparison used 16 repositories, three paired trials per repository, 48 fresh sessions per arm. The two evaluation cohorts and eight development projects have no repository or content overlap. Each evaluation included four short files and four missing-dependency controls. Cases were sampled from public GitHub search results by eligibility and size. They represent this narrow workflow. They are not a random sample of Aider users.

Local Ollama 0.40.16 served Qwen3 8B with 32,768 context, thinking disabled, temperature 0.2 and a matched seed within each pair. The completion limit was 256 tokens for Ask and 1,024 for editing. Host audits matched all requests outside the reference file, checked all 192 completions and found no input truncation. Reported token totals include failed calls and cache reads exactly once. Elapsed times include preparation, Aider startup and inference, excluding grading. They depend on local hardware, cache state and machine load. No dollar savings were measured.

Each study required at least 25% savings in total tokens and tokens per verified result, a positive lower bound for savings, no lost verified pairs, no new unsupported changes and at most 10% extra time. A single lost pair is enough to withhold adoption. Repeated trials stay grouped by repository for uncertainty estimates. The independent Python check uses 5,000 bootstrap draws, while the CLI uses 2,000.

| Study | Comparison | SHA-256 of exported comparison.json |
| --- | --- | --- |
| Editing | `cmp-ee26cd8ab0f9a526a82f6416` | `e27a335a198059b9b58c4e65552bb0c380fd79487f1d9533817b7cff3d22afba` |
| Ask | `cmp-166e8bda4b4851833f64445e` | `66cc15b381aa37d5fa7827a0d6c1256653de8a01f9f36fd3a8842905a6f35121` |
