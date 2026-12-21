# Decide whether to keep an agent change

Start with one failure you can verify independently. The CLI records the original and the proposed change, runs each on the same examples, and shows which cases got better or worse. Only a qualifying confirmed run can advance the local version. Your application stays unchanged.

## Connect a coding agent

Use Node 24 and a trusted local copy of `agent-lab.mjs`. From the project root, review `node ./agent-lab.mjs install --preview` and run `node ./agent-lab.mjs install`. No registry lookup or login is needed. This installs project skills for Codex and Claude Code and keeps the executable at `.agent-lab/bin/agent-lab.mjs`. Rerunning the same installer is safe. Review any conflicting local versions before replacing them. An existing coding agent session may need to reload its skills.

You can give your coding agent this request.

> Use the local Agent Lab skill. Find a failing or expensive development case, try one small change and show which tasks improved or regressed. Include actual writes where possible. Keep my original and give me the report. Ask me whether to accept the fix, keep iterating or go back.

Use `node .agent-lab/bin/agent-lab.mjs` in place of `agent-lab` below for a portable installation. Run from the same directory throughout. For a local npm install use `./node_modules/.bin/agent-lab` from the installation directory. Read `agent-lab guide --help` for individual topics.

Before running a project, use a trusted copy of the CLI and review `agent-lab guide trust`. Check `doctor --config lab.json` for the files and planned work. Custom host code and repeat local model runs need a reviewed digest. Use `share BUNDLE` for aggregate results and `guide privacy` for retention and cleanup.

## First result without a model

In a fresh directory, use the installed command or an absolute path to the portable file. macOS requires sandbox-exec. On Linux, use Docker with a cached node@sha256:a5f4366e834695d5f363b920c104953a535d3a9864d1bdf74566a0ebe01daee5 image for standalone guests.

```sh
printf '%s\n' 'export default value => value.trim()' > agent.mjs
printf '%s\n' 'export default value => value.trim().toUpperCase()' > fix.mjs
printf '%s\n' '{"input":"  abc ","expected":"ABC"}' '{"input":" XYZ ","expected":"XYZ"}' > evals.jsonl
agent-lab cases evals.jsonl --out agent-lab.cases.json
agent-lab start --entry agent.mjs --candidate fix.mjs --hypothesis "Normalize letter case"
```

This checks an offline function. Expect 1/2 → 2/2 and a **hold** (exit 2). It is development evidence with no measured token cost. Open `.agent-lab/setup/review.html` to inspect the exact change. Now check correctness independently of the version decision.

```sh
agent-lab gate .agent-lab/setup/evidence --base agent.mjs --candidate fix.mjs --require answer --junit checks.xml
agent-lab history --out versions.html
```

Expect exit 0 for those functional checks. `gate --release` on the same evidence exits 2. A changed file fails the byte match. To investigate a missing or failed check, use `checks BUNDLE --json` or open the trial in the report. `restore v1 --out original.mjs` recovers the original bytes.

For a second example, [fix duplicate SQLite writes](repair-tutorial.md) using the recorded journal. Use [targeted checks](fixes.md) for a narrow bug that a broad improvement threshold could miss.

## Your own project

- Preview `agent-lab cases` before copying any dataset. Supply independently reviewed labels. Use `guide cases` for JSON/JSONL and exported development bundles. Private data, logs and labels stay on your machine. Detection of secrets and hidden splits is best effort. Keep all evaluation secrets and final examples separate.
- For a new project with an existing labeled workload, `agent-lab start --entry agent.mjs` measures the baseline and prioritizes failures. Add `--model MODEL` for local single-step prompts or supported JavaScript SDKs. Use `--objective reliability` to assess quality gains instead of savings. To prepare files without executing anything, use `setup`. Review any project-supplied host code, adapter and verifier before running.
- If the baseline is measured, edit the saved candidate and hypothesis. Run `agent-lab iterate --out review.html --bundle evidence`. Use fresh output paths each time. Inspect `result.decision`, `result.quality` and `result.warning` even on nonzero exit. Start, setup and iterate preserve an existing snapshot. Use `--name NAME` on setup or start for a fresh one. For named studies pass `--config .agent-lab/setups/NAME/lab.json` to later commands. Repeat `--entry FILE` for a custom original path.
- For LangGraph, OpenAI Agents SDK or Vercel AI SDK, see `guide frameworks`. These integrations run an isolated JavaScript entry with a local model on macOS. For a real OpenClaw calendar with custom dev requests and policy code use `guide openclaw`. It runs against local test calendars only. For an offline SQLite write audit use `guide effects`. A generic exact-answer grade cannot prove a write happened.
- Review the hypothesis, costs, held-out groups and stopping rule before using `iterate --split final` once. See `guide decisions` for the eligibility rules. A version can be better and still have failures. Check every remaining obligation separately.

## Continuous checks

For a fresh run on trusted, reviewed files, `agent-lab gate --config lab.json --require journal --junit tests.xml` compares both configured files on dev and never selects a version. Use names from your verifier. A generated setup that copied a proposed change requires `--candidate FILE` pointing at the version under review. To test new project bytes, prepare a fresh setup first. The default gate checks every matched trial for a verified, correctly formatted, supported candidate answer. Repeat `--require NAME` to require each named condition on every trial. Every occurrence must pass on the candidate and the named condition must be measured on both sides.

For saved evidence, run `agent-lab gate evidence --base original.mjs --candidate proposed.mjs --require journal --release --json`. This checks source identity and the same functional conditions plus eligibility for local promotion. It does not run guest code, consult the current version history, deploy, or attest that a dataset was truly unseen. Compare hashes against a trusted source. Bundles are checksummed, not signed. Use `result.delta` for scored pairs, verified counts, lost and fixed trials and identical replies with different effects. The gate exits 0 on pass, 1 on observed failure and 2 on unknown, incomplete evidence or invalid invocation. Synthetic fixture measurements cannot pass. A valid JUnit file contains only trial identifiers and check summaries. Use non-sensitive names. Keep raw bundles, reports and command logs private.

## Design references

[LangSmith](https://docs.langchain.com/langsmith/compare-experiment-results) and [Braintrust](https://docs.braintrust.dev/evaluate/compare-experiments) informed the paired case comparison. [Anthropic's evaluation guidance](https://www.anthropic.com/research/demystifying-evals-for-ai-agents) informed the separate review of the final state and the execution trace. [Promptfoo's CI workflow](https://www.promptfoo.dev/docs/integrations/ci-cd/) informed the automation interface. Agent Lab's thresholds are local project decisions. Validate them against your own quality, latency and cost requirements.
