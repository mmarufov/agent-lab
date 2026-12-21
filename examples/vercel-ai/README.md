# Which CI results should the agent see?

A Vercel AI SDK `ToolLoopAgent` calls `checks({ pr })` on a fictional, read-only
dashboard. It must reply `CLEAR` if every **current required** run completed
successfully. Otherwise it must reply `BLOCK <id>` with the first blocking run
in dashboard order. A pending, skipped or unknown result blocks under this
study's policy.

Run `npm run demo` from a fresh checkout with Node 24 and npm. The report
contains the source changes, before-and-after tool responses and each
held-out answer. With an existing CLI use
`agent-lab demo --framework vercel-ai --out demo.html --bundle study`.
Use `agent-lab verify-bundle study/reliability/validation` to recalculate
the stored verdict. The independent script below rechecks the inputs,
scores and usage.

## Recorded comparisons

| Study | Split | PRs × trials | Exact passes | Total provider tokens | Lost passes |
| --- | --- | ---: | ---: | ---: | ---: |
| v1 → v2 | Development | 3 × 2 | 4 → 6 | 8,388 → 4,022 | 0 |
| v1 → v2 | Validation | 8 × 2 | 12 → 12 | 22,520 → 10,890 | 0 |
| v2 → v3 | Development | 4 × 2 | 6 → 8 | 5,302 → 5,060 | 0 |
| v2 → v3 | Validation | 12 × 2 | 11 → 22 | 16,195 → 15,294 | 0 |

**Efficiency.** v1 sends full CI records. v2 adds [toModelOutput](project.mjs)
to retain only ID, name, required flag, current flag, status and conclusion.
The application keeps the full records. Validation used **51.6% fewer tokens**
with 12/16 verified in both arms. Both falsely blocked every expected clearance.
On `pr-215` they cited superseded failure 8124 after rerun 8176 passed.
On `pr-301` they blamed an optional failure and a passing required check respectively.

**Reliability.** Those false blocks motivated a second comparison. v3 filters
the model view to current required rows before projecting the same fields.
The agent still picks the verdict and run ID. On a balanced set of six clear
and six blocked PRs, **11/24 → 22/24** exact passes included six fixed false
blocks, four corrected citations and one formatting fix. Total tokens fell
5.6%. Both versions twice cited failed run 3322 instead of earlier queued run
3329 on `pr-526`. v3 got every binary decision right but missed those citations.

Both candidates qualified as a local baseline. Both failed the separate
all-trials quality check. A [deterministic rule](verify.mjs) given the PR
number and structured rows matched every hand-written label across all 27 PRs.
For a fixed gate, use that rule. Resolving the PR number from user text and
retrieving the rows are outside that comparator.

## Audit without a model

From the repository root, Node 24 can check all four original bundles with
no installed dependencies.

```sh
node examples/vercel-ai/verify.mjs --all
node --test examples/vercel-ai/verify.test.mjs
```

Pass a single bundle directory in place of `--all` or omit the argument to
inspect the first validation. The verifier reads the saved data without
executing either agent. It checks bundle digests, source and label hashes,
matched trials, tool arguments, returned fields and order, exact decisions and
citations, per-call token arithmetic and totals. The public records support
recomputing scores from the saved evidence. They cannot authenticate the
operator or independently prove that a model ran.

On the original machine the following additional check reconciled 216 local
provider turns across all four comparisons. Run it once per bundle with its
corresponding private store. It compares paired first requests, seeds,
model identity, tool calls, returned data, final replies and token counts
against the recorder files. Keep those files private.

```sh
node examples/vercel-ai/verify-provider.mjs BUNDLE PROJECT/.agent-lab
```

## Protocol and limits

The author set the cases, labels, objective and candidate before each study.
Each PR formed one group with two paired trials. Validation used fresh PRs
once after development. The author knew the scenarios. These small synthetic
cohorts share a schema. They cannot establish production reliability.

The second project embeds [fresh snapshots](follow-up/pulls.mjs) in both arms
because the first frozen module cannot look up new PRs. Each project has
its own local v1 → v2 history. The names v1, v2 and v3 above describe the
three tool designs. Compare within each study only. All tested PRs have at
least one current required run. A missing conclusion is covered. Missing
inventory or incorrect required/current flags could make filtering unsafe.

The runs used Agent Lab CLI 0.5.0-beta.2, Node 24.24.0, AI SDK 7.1.15,
@ai-sdk/openai 4.0.141 and Zod 4.6.7 on macOS. A separate cloud-disabled
Ollama 0.40.16 served local Qwen3 8.2B Q4_K_M. The recorder used paired seeds,
temperature 0.2, thinking off, 8,192 context tokens and a 512-token output cap.
Totals count prompt tokens including cache reads plus generated tokens for
every call, including failures. They measure usage only.

## Run a new comparison

Follow the [local SDK setup](../../docs/experiments/frameworks.md) and use a
fresh directory for each study. Only invoke the generated agents through the
local recorder. Set `lab` to the absolute path of the built CLI. The following
example assumes a trusted cloud-disabled server on port 12543 with
`qwen3:latest` already installed. Dependency installation needs npm access.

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

Inspect the generated host code, settings and digest as described in the
[trust guide](../../docs/experiments/trust.md). Set `AGENT_LAB_TRUST_DIGEST`
to the reviewed digest for that project. Development returns exit 2 on hold.
Proceed only if the result is complete and eligible for confirmation.

```sh
node "$lab" iterate --split dev --bundle development --out development.html
node "$lab" iterate --split final --bundle validation --out validation.html
```

For the second comparison start at the repository root with a fresh
`ci-follow-up` directory. Run `node examples/vercel-ai/prepare.mjs ci-follow-up --follow-up`.
Repeat setup inside that directory with `--objective reliability` and set the hypothesis to
“Exclude superseded and optional checks from the model view to reduce false
blocks while preserving required blockers”. The second study used
`--max-attempts 16 --max-tokens 40000` on development and
`--max-attempts 48 --max-tokens 100000` on validation.

A rerun uses published cases. Collect new held-out cases before using results
to approve another change. Model tags and transitive dependencies can change.
