# Which check blocks the merge?

A Vercel AI SDK `ToolLoopAgent` reads a fictional CI dashboard. It must
return `CLEAR` if all current required checks passed, or `BLOCK` followed
by the first blocking run ID in dashboard order. Each study changed what
the model sees of the tool result, and the application kept the original
data.

| Folder | Change | Exact answers | Tokens |
| --- | --- | ---: | ---: |
| efficiency | Send six fields per run | 12 → 12 of 16 | 22,520 → 10,890 |
| reliability | Keep only current required runs | 11 → 22 of 24 | 16,195 → 15,294 |

The first change cut total tokens by 51.6%, but both versions still
blocked all four attempts that should have cleared. We tested the second
change on a separate, balanced set, where it fixed 11 answers and lost
none. On pr-526, both versions still cited run 3322 on both trials instead
of the earlier queued run 3329.

Each folder holds a development and a validation bundle. The studies used
different cases, so compare versions only within a study. Run these from
the exported directory with a trusted CLI.

```sh
agent-lab verify-bundle efficiency/validation
agent-lab usage efficiency/validation
agent-lab verify-bundle reliability/validation
agent-lab triage reliability/validation --require answer
agent-lab gate reliability/validation --release --require tool:checks --require answer
```

The last two commands exit 1 because of the two wrong citations, and
that's expected. Both candidates met the criteria for a better local
baseline, but neither passed the full release check. No live model or
GitHub connection is needed.

Qwen3 8B ran locally with two trials per case, on fictional data. A
deterministic check on the structured rows matched all 27 labels, so if
your merge policy is fixed, use that rule instead. The experiments measure
how tool design affects this model. They can't predict hosted prices or
accuracy on another project.

To recheck the original data, answers and usage independently of the CLI,
run `node examples/vercel-ai/verify.mjs --all` from a source checkout. The
[experiment guide](https://github.com/mmarufov/agent-lab/tree/main/examples/vercel-ai)
covers the protocol, source files, assumptions and rerun instructions.
