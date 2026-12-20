# Agent Lab direction

Agent Lab helps a developer decide whether a specific change to an agent's
instructions, tools, or model settings improves its behavior. Use controlled
deployment scenarios, recorded tool evidence, and independent checks to explain
the result. The developer should understand and be able to reproduce the work.

This file sets current priorities. [The original brief](history/brief.md) contains
broader possibilities; it is not a requirement to implement all of them. Check
the current source and results before treating any planned capability as built.

## Direction check

Before a substantial feature, new dependency/service, or milestone PR, answer:

1. **Problem:** What concrete difficulty does this solve, and for whom?
2. **Evidence:** What observable result would show success or failure? For an
   agent comparison, name the baseline, the one intended change, and the cases.
3. **Judgment:** What existing Eve or other installed capability can we reuse?
   Explain the simplest useful approach and its main tradeoff.
4. **Scope:** Does this advance the next complete demo within the available time
   and cost? Necessary infrastructure can support a milestone without being a
   standalone showcase feature. Defer additions without a clear purpose.
5. **Understanding:** Can the developer explain the callers, runtime, data flow,
   implementation choice, and verification? Teach one concrete step at a time.

Summarize the problem, change, evidence, and tradeoff briefly in chat before
meaningful implementation. Afterward, report the actual result and limitations.
Use this to choose build now, defer, or drop; it is not an extra approval gate for
already-authorized work. Small edits within an agreed step need no new review.

Credible technical discussion comes from decisions, reproducible findings,
tradeoffs, and understanding. Keep implemented, tested, measured, and
deployed claims distinct. An unsuccessful experiment can still be useful.

## Current scope

The [CLI](../packages/cli/) compares two versions locally. Each new integration
needs a repeatable task, an independent check and useful failure evidence. The
[calendar case study](experiments/openclaw/) shows why relative improvement
and permission to release need separate criteria. A productive change should
make at least one of those decisions easier to reproduce or interpret.

The ticket and deployment workbenches are independent applications in this
workspace. See the [ticket verification guide](verification/), the
[original investigator design](history/investigator.md) and its
[measured baseline](CASE_BASELINE.md) before extending them.
