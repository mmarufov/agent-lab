# Decide whether to keep an agent change

Agent Lab records the original and a proposed change, runs both on the same examples and shows which cases got better or worse. Start with one failure you can verify independently. Your application stays unchanged, and only a qualifying confirmed run can advance the local version.

## Connect a coding agent

You need Node 24 and a trusted local copy of `agent-lab.mjs`. From the project root, review `node ./agent-lab.mjs install --preview`, then run `node ./agent-lab.mjs install`. No registry lookup or login is needed. It installs project skills for Codex and Claude Code and keeps the executable at `.agent-lab/bin/agent-lab.mjs`. Rerunning it is safe, but review conflicting local versions before replacing them. An open coding agent session may need to reload its skills.

Then give your coding agent this request:

> Use the local Agent Lab skill. Find a failing or expensive development case, try one small change and show which tasks improved or regressed. Include actual writes where possible. Keep my original and give me the report. Ask me whether to accept the fix, keep iterating or go back.

The commands below call `agent-lab`. Use `node .agent-lab/bin/agent-lab.mjs` instead for the portable installation, or `./node_modules/.bin/agent-lab` from the installation directory for a local npm install. Run everything from the same directory. `agent-lab guide --help` lists the topics.

Before running a project, read `agent-lab guide trust`, check the files and planned work with `doctor --config lab.json`, and review any project-supplied host code, adapter and verifier. Custom host code and repeat local model runs need a reviewed digest. Use `share BUNDLE` for aggregate results, and see `guide privacy` for retention and cleanup.

## First result without a model

In a fresh directory, call the installed command or the portable file by its absolute path. macOS requires sandbox-exec. On Linux, standalone guests run in Docker from a cached `node@sha256:a5f4366e834695d5f363b920c104953a535d3a9864d1bdf74566a0ebe01daee5` image.

```sh
printf '%s\n' 'export default value => value.trim()' > agent.mjs
printf '%s\n' 'export default value => value.trim().toUpperCase()' > fix.mjs
printf '%s\n' '{"input":"  abc ","expected":"ABC"}' '{"input":" XYZ ","expected":"XYZ"}' > evals.jsonl
agent-lab cases evals.jsonl --out agent-lab.cases.json
agent-lab start --entry agent.mjs --candidate fix.mjs --hypothesis "Normalize letter case"
```

This checks an offline function. Expect 1/2 → 2/2 and a hold (exit 2), because it's development evidence with no measured token cost. Open `.agent-lab/setup/review.html` to inspect the exact change, then check correctness separately from the version decision:

```sh
agent-lab gate .agent-lab/setup/evidence --base agent.mjs --candidate fix.mjs --require answer --junit checks.xml
agent-lab history --out versions.html
```

The functional checks exit 0, but `gate --release` on the same evidence exits 2 because it also requires promotion eligibility. If either file changes, the byte match fails. To investigate a missing or failed check, run `checks BUNDLE --json` or open the trial in the report. `restore v1 --out original.mjs` recovers the original bytes.

Next, [fix duplicate SQLite writes](repair-tutorial.md) using the recorded journal. For a narrow bug that a broad improvement threshold could miss, use [targeted checks](fixes.md).

## Your own project

1. Preview `agent-lab cases` before copying any dataset, and supply independently reviewed labels (`guide cases` covers JSON/JSONL and exported development bundles). Private data, logs and labels stay on your machine. Secret and hidden-split detection is best effort, so keep all evaluation secrets and final examples separate.
2. With an existing labeled workload, `agent-lab start --entry agent.mjs` measures the baseline and prioritizes failures. Add `--model MODEL` for local single-step prompts or supported JavaScript SDKs, and `--objective reliability` to assess quality gains instead of savings. `setup` prepares the files without running anything.
3. Once the baseline is measured, edit the saved candidate and hypothesis and run `agent-lab iterate --out review.html --bundle evidence`, using fresh output paths each time. Inspect `result.decision`, `result.quality` and `result.warning` even on a nonzero exit.
4. Review the hypothesis, costs, held-out groups and stopping rule, then use `iterate --split final` once. See `guide decisions` for the eligibility rules. A version can be better and still have failures, so check every remaining obligation separately.

Start, setup and iterate preserve an existing snapshot. For a fresh one, pass `--name NAME` to setup or start, then `--config .agent-lab/setups/NAME/lab.json` to later commands. For a custom original path, repeat `--entry FILE`.

See `guide frameworks` for LangGraph, OpenAI Agents SDK or Vercel AI SDK, which run as an isolated JavaScript entry with a local model on macOS. `guide openclaw` covers a real OpenClaw calendar with custom dev requests and policy code, against local test calendars only. For an offline SQLite write audit, see `guide effects`, because a generic exact-answer grade can't prove that a write happened.

## Continuous checks

For a fresh run on trusted, reviewed files, `agent-lab gate --config lab.json --require journal --junit tests.xml` compares both configured files on dev and never selects a version. By default it requires a verified, correctly formatted, supported candidate answer on every matched trial. Repeat `--require NAME` for each condition from your verifier that must hold on every trial. Every occurrence must pass on the candidate, and the condition must be measured on both sides. If a generated setup copied a proposed change, pass `--candidate FILE` for the version under review. To test new project bytes, prepare a fresh setup first.

For saved evidence, run `agent-lab gate evidence --base original.mjs --candidate proposed.mjs --require journal --release --json`. This checks source identity, the same functional conditions and eligibility for local promotion. It doesn't run guest code, consult the current version history or deploy, and it can't attest that a dataset was truly unseen. Bundles are checksummed, not signed, so compare hashes against a trusted source. `result.delta` holds the scored pairs, verified counts, lost and fixed trials and identical replies with different effects.

The gate exits 0 on pass, 1 on an observed failure and 2 on unknown or incomplete evidence or an invalid invocation. Synthetic fixture measurements can't pass. A valid JUnit file contains only trial identifiers and check summaries, so use non-sensitive names. Keep raw bundles, reports and command logs private.

## Design references

The paired case comparison draws on [LangSmith](https://docs.langchain.com/langsmith/compare-experiment-results) and [Braintrust](https://docs.braintrust.dev/evaluate/compare-experiments), the separate review of final state and execution trace on [Anthropic's evaluation guidance](https://www.anthropic.com/research/demystifying-evals-for-ai-agents), and the automation interface on [Promptfoo's CI workflow](https://www.promptfoo.dev/docs/integrations/ci-cd/). Agent Lab's thresholds are local project decisions, so validate them against your own quality, latency and cost requirements.
