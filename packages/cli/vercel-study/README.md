# Which check blocks the merge?

A Vercel AI SDK ToolLoopAgent reads a fictional CI dashboard. It must return
CLEAR if all current required checks passed, or BLOCK followed by the first
blocking run ID in dashboard order. We changed the model's view of the tool
result, keeping the original data available to the application.

| Folder | Change | Exact answers | Tokens |
| --- | --- | ---: | ---: |
| efficiency | Send six fields per run | 12 → 12 of 16 | 22,520 → 10,890 |
| reliability | Keep only current required runs | 11 → 22 of 24 | 16,195 → 15,294 |

The first comparison cut total tokens by 51.6%. Both versions still blocked
all four attempts that should have cleared. We tested the second change on
a separate balanced set. It fixed 11 answers and lost none. Both versions
still cited run 3322 instead of earlier queued run 3329 twice on pr-526.

Each folder contains development and validation bundles. Compare versions
within each study only. From the exported directory, use a trusted CLI.

```sh
agent-lab verify-bundle efficiency/validation
agent-lab usage efficiency/validation
agent-lab verify-bundle reliability/validation
agent-lab triage reliability/validation --require answer
agent-lab gate reliability/validation --release --require tool:checks --require answer
```

The last two commands exit 1 because of the two wrong citations. Both
candidates met the criteria for a better local baseline. Neither passed
the full release check. No live model or GitHub connection is needed.

Qwen3 8B ran locally with two trials per case. The data is fictional.
A deterministic check on the structured rows matched all 27 labels.
Use that rule for a fixed policy. The experiments measure the effect of
tool design on this model. They cannot predict hosted prices or accuracy
on another project.

From the source checkout run `node examples/vercel-ai/verify.mjs --all`
to recheck the original data, answers and usage independently of the CLI.
The [experiment guide](https://github.com/mmarufov/agent-lab/tree/main/examples/vercel-ai)
includes the protocol, source files, assumptions and rerun instructions.
