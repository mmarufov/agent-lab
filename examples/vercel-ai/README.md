# Which CI results should the agent see?

This example tests a Vercel AI SDK `ToolLoopAgent` that calls `checks({ pr })`
on a fictional, read-only CI dashboard. If every current required run
completed successfully, the agent must reply `CLEAR`. Otherwise it must reply
`BLOCK <id>` with the first blocking run in dashboard order. Under this
study's policy, a pending, skipped or unknown result also blocks.

To see the results, run `npm run demo` from a fresh checkout with Node 24 and
npm. The report shows the source changes, the tool responses before and after
each change, and every held-out answer. If you already have the CLI, use
`agent-lab demo --framework vercel-ai --out demo.html --bundle study` instead.
`agent-lab verify-bundle study/reliability/validation` recalculates the stored
verdict, and the independent script described below rechecks the inputs,
scores and usage.

## Recorded comparisons

| Study | Split | PRs × trials | Exact passes | Total provider tokens | Lost passes |
| --- | --- | ---: | ---: | ---: | ---: |
| v1 → v2 | Development | 3 × 2 | 4 → 6 | 8,388 → 4,022 | 0 |
| v1 → v2 | Validation | 8 × 2 | 12 → 12 | 22,520 → 10,890 | 0 |
| v2 → v3 | Development | 4 × 2 | 6 → 8 | 5,302 → 5,060 | 0 |
| v2 → v3 | Validation | 12 × 2 | 11 → 22 | 16,195 → 15,294 | 0 |

### Trimming the tool output (v1 → v2)

v1 sends the full CI records to the model. v2 adds
[`toModelOutput`](project.mjs) so the model only sees six fields per run: ID,
name, required flag, current flag, status and conclusion. The application
still keeps the full records. On validation, v2 used 51.6% fewer tokens and
both versions verified 12/16.

The matching score hid a shared problem: both versions blocked every PR that
should have been cleared. On `pr-215`, they cited superseded failure 8124 even
though rerun 8176 had passed. On `pr-301`, one version blamed an optional
failure and the other blamed a required check that had passed.

### Filtering what the model sees (v2 → v3)

Those false blocks motivated the second comparison. v3 filters the model's
view down to current required runs before projecting the same six fields. The
agent still chooses the verdict and the run ID. On a balanced set of six PRs
that should clear and six that should block, exact passes went from 11/24 to
22/24. The 11 gains were six fixed false blocks, four corrected citations and
one formatting fix. Total tokens fell 5.6%.

On `pr-526`, both versions cited failed run 3322 on both trials instead of
the earlier queued run 3329. v3 got every clear-or-block decision right but
missed those two citations.

### What this does and doesn't show

Both candidates qualified as a new local baseline, and both failed the
separate check that requires every trial to pass. A
[deterministic rule](verify.mjs) given the PR number and the structured rows
matched every hand-written label across all 27 PRs. If your merge policy is
fixed, use that rule. It doesn't cover the other steps the agent handles:
working out the PR number from the user's message and fetching the rows.

## Audit without a model

From the repository root, Node 24 can check all four original bundles without
installing anything:

```sh
node examples/vercel-ai/verify.mjs --all
node --test examples/vercel-ai/verify.test.mjs
```

To check a single bundle, pass its directory instead of `--all`. With no
argument, the script checks the first validation bundle. The verifier reads
the saved data and never runs either agent. It checks bundle digests, source
and label hashes, trial matching, tool arguments, returned fields and their
order, exact decisions and citations, and the per-call token arithmetic and
totals.

The public records are enough to recompute every score from the saved
evidence. They can't authenticate who ran the study, and they can't prove on
their own that a model actually ran.

On the original machine, one more check reconciled 216 local provider turns
across all four comparisons. It compares paired first requests, seeds, model
identity, tool calls, returned data, final replies and token counts against
the recorder files. Run it once per bundle with that bundle's private store,
and keep those files private.

```sh
node examples/vercel-ai/verify-provider.mjs BUNDLE PROJECT/.agent-lab
```

## Protocol and limits

The author fixed the cases, labels, objective and candidate before each study.
Each PR was one group with two paired trials. Validation ran once, on fresh
PRs, after development was done. The author knew the scenarios, and these are
small synthetic sets that share a schema, so they can't establish production
reliability.

The second project embeds [fresh snapshots](follow-up/pulls.mjs) in both
versions because the first frozen module can't look up new PRs. Each project
has its own local v1 → v2 history, so v1, v2 and v3 above are names for the
three tool designs rather than version numbers from one history. Compare
within each study only.

Every tested PR has at least one current required run. A missing conclusion
is handled, but a missing inventory or wrong required/current flags could make
the filtering unsafe.

The runs used Agent Lab CLI 0.5.0-beta.2, Node 24.24.0, AI SDK 7.1.15,
@ai-sdk/openai 4.0.141 and Zod 4.6.7 on macOS. A separate Ollama 0.40.16
server with cloud features disabled served Qwen3 8.2B Q4_K_M locally. The
recorder used paired seeds, temperature 0.2, thinking off, an 8,192-token
context and a 512-token output cap. Token totals count prompt tokens
(including cache reads) plus generated tokens for every call, failed calls
included. They measure token usage only.

## Run a new comparison

Follow the [local SDK setup](../../docs/experiments/frameworks.md) and use a
fresh directory for each study. Only run the generated agents through the
local recorder. Set `lab` to the absolute path of the built CLI. The example
below assumes a trusted model server on port 12543 with cloud features
disabled and `qwen3:latest` already installed. Installing the dependencies
needs npm access.

```sh
mkdir ci-study
node examples/vercel-ai/prepare.mjs ci-study
cd ci-study
printf '%s\n' '{"private":true,"type":"module"}' > package.json
npm install --ignore-scripts --no-audit --no-fund --save-exact ai@7.1.15 @ai-sdk/openai@4.0.141 zod@4.6.7
node "$lab" setup --framework vercel-ai --entry agent.mjs --candidate candidate.mjs \
  --hypothesis "Project CI tool results to six fields per run to reduce tokens while preserving verdicts and run IDs" \
  --objective efficiency --port 12543 --model qwen3:latest
node "$lab" doctor --config .agent-lab/setup/lab.json
```

Review the generated host code, settings and digest as described in the
[trust guide](../../docs/experiments/trust.md), then set
`AGENT_LAB_TRUST_DIGEST` to the digest you reviewed for that project. The
development run exits 2 when the result is on hold. Only continue if it's
complete and eligible for confirmation.

```sh
node "$lab" iterate --split dev --bundle development --out development.html
node "$lab" iterate --split final --bundle validation --out validation.html
```

For the second comparison, start at the repository root with a fresh
`ci-follow-up` directory and run
`node examples/vercel-ai/prepare.mjs ci-follow-up --follow-up`. Repeat the
setup inside that directory with `--objective reliability` and
`--hypothesis "Exclude superseded and optional checks from the model view to reduce false blocks while preserving required blockers"`.
The second study used `--max-attempts 16 --max-tokens 40000` for development
and `--max-attempts 48 --max-tokens 100000` for validation.

A rerun uses cases that are now public, so collect new held-out cases before
using the results to approve another change. Model tags and transitive
dependencies can also change over time.
