# Reproduce a CI diagnosis check

Use these steps to check the grader, rebuild the development cases, curate
and lock a held-out set, and replay a finished comparison.

Run the commands below with Node 24 in this directory. The first grades an
original synthetic control offline, and its simulated read and request
exercise only the verifier. The second runs the negative controls and the
independent arithmetic tests.

```sh
node sample.mjs | node grade.mjs
node --test grade.test.mjs audit.test.mjs release.test.mjs
```

The sample should pass all checks. For an actual single-case Pi smoke test, use
`node sample.mjs "$DATA"` with an empty private data directory, then point
`config.mjs` at that directory. Keep smoke tests out of scored trials.

## Rebuild the eight development cases

```sh
umask 077
DATA=$(mktemp -d)
CACHE=$(mktemp -d)
node fetch-dev.mjs "$CACHE"
node dev.mjs "$CACHE" "$DATA"
```

The fetch step needs internet access and an authenticated GitHub CLI on the
trusted host. It checks both fetched and cached bytes against the raw SHA-256
pins in [dev-sources.json](dev-sources.json). GitHub Actions logs expire, so
keep the cache privately for offline use, including `mocha.meta.json`. A
missing or changed log blocks reconstruction, and replacing it would define a
new benchmark.

Seven cases use [PatchRail's frozen archive](https://github.com/patchrail/patchrail/tree/c2bba6cb62906880831049676c8d4cc54a33eb20/examples/real-world),
which identifies failed runs, but the original step metadata for these
archived excerpts wasn't independently recovered. Jellyfin has a passing
suite after a compilation error, containerd includes distracting resource
messages, Grafana repeats one call-signature error, Express and React are
short, Phoenix needs four failing tests and Signal is intentionally cut after
line 5. Mocha is a complete public job with a successful formatting check and
nonfatal dependency warnings. Keep the archive README and the expected
answers out of the guest. Jellyfin pilot and timing-rehearsal calls are
excluded.

## What the scores mean

[task.txt](task.txt) asks for extractive diagnoses, so each quote is part of
the claim. Every entry in a case's `labels.facts` is mandatory, and each fact
accepts any listed pair of a 1-based source line and a verbatim substring. In
this synthetic example, one row supports both a named test and a discrepancy:

```json
{"outcome":"failed","facts":[
  {"name":"target","any":[[3,"test_empty_basket"]]},
  {"name":"failure","any":[[3,"expected 0, got 1"]]}
]}
```

- **Correct** means the expected outcome and every required literal appear in
  the structured answer. It ignores exposure and location.
- **Citations** requires every fact on its accepted line and every quote to be
  verbatim and relevant. The complete numbered source line must also appear in
  a successful read or grep result and in the recorded model request for that
  tool ID, so a truncated grep hit alone doesn't count. Reference links can
  include an exposed but irrelevant quote so a reviewer can see why the answer
  failed.
- **Format** requires bare JSON and 4–320 characters per quote. A JSON code
  fence can fail format while leaving an otherwise verifiable diagnosis
  intact. Unknown fields, duplicate keys and ambiguous responses can't be
  graded as correct, and the checker doesn't judge arbitrary prose.
- **Unsupported** conservatively flags any nonempty answer with invalid or
  incomplete citations, or with a wrong affirmative outcome. An insufficient
  answer is an abstention. The flag can include false negatives, such as a
  useful extra quote outside the rubric, so it isn't a count of proven
  hallucinations.

The runner counts an answer as verified only when it's correct, its citations
are supported and it has no unsupported flag. It checks settlement, tool IDs
and trace integrity separately, because the grader can't authenticate the
recorder by itself. See the [decision rules](../../docs/experiments/protocol.md).

## Holdout acquisition and custody

An independent curator ran the fixed lists in [collect.mjs](collect.mjs) on
public GitHub Actions runs created 2026-11-15 through 2026-12-10, a window
that predates the four feasibility job probes. The candidate pool was bounded
to the first 25 runs per status and repository, and ascending SHA-256 of
`lab-ci-v1/` plus run ID selects at most five. Only first attempts in public
repositories qualify. From the first 100 jobs per run, the collector takes
the first job in the same seeded order by job ID that has the requested
conclusion and a matching step. Raw logs must be 500–85,000 bytes, and
collection retains up to two per repository.

Of 60 repository queries, 58 produced audit records. Among 200 run decisions,
10 failed the attempt/public check, 42 lacked an eligible job and 84 failed
size, which left 64 logs from 36 repositories in the pool. The 28 second jobs
were set aside. Before scoring, the curator chose 16 first jobs with distinct
repositories, revisions, job URLs and raw hashes, and the other 20
repositories went unused. The choice was purposive across diagnostic types,
sizes, clear step evidence and different workflows, excluding mirrored
incidents and recurring failure patterns. No model outcomes informed
selection, but this is a small convenience sample. The curated split
contains 12 failed jobs, two successful jobs and two deliberately truncated
prefixes from other failed jobs, so report those cutoffs separately from
natural failures. A second reviewer checked the cutoff excerpts and
successful summaries, plus the development Signal and containerd controls,
but this wasn't a full second annotation of all logs.

To collect a new workload, run the following outside the repository from an
empty private directory. Set PI to the absolute example directory. Supply a
random 32-byte hex key via protected stdin from the curator's separate store.
Keep both the agent and the patch author away from this store and all private
data. A shared account alone can't enforce that separation.

```sh
node "$PI/collect.mjs" failure 0 50 < "$KEYFILE"
node "$PI/collect.mjs" healthy 0 10 < "$KEYFILE"
```

The cache contains AES-256-GCM records with independent nonces. The curator
uses `open(file,key)` from collect.mjs to inspect each selected job's step
conclusions and original evidence. Decode `raw` from base64 and call
`prepare(bytes,cutoff)` for numbered text, preserving the original hashes,
source URLs, sizes and edit records. The line map is 1-based identity after
newline normalization, and a cutoff is the inclusive last retained line.
Sanitization removes ANSI escapes, strips control characters, masks email
addresses and recognizable token patterns, and removes URL queries. Inspect
the residual content before sharing. These rules can't certify anonymity or
grant redistribution rights.

Use `seal("selection.bin",key,{selection,candidates})` in the curator process.
Each selection entry has `file` (the encrypted cache filename), an optional
`cutoff` and `labels` as above, and the candidates array contains each
repository's decrypted event ledger. Keep labels and raw data out of Git. The
freeze step checks all 24 reference answers with simulated full exposure,
checks uniqueness, orders the final cases by salted URL hash and writes an
encrypted holdout and a public commitment. Record the receipt digest
separately.

```sh
node "$PI/lock.mjs" freeze "$DATA" < "$KEYFILE"
```

After the patch author records a candidate hash and stops tuning, the curator
checks the hash against the selected file and records that decision. The
release command validates the receipt and records the supplied hash, but it
can't independently establish that the author has finished tuning.

```sh
node "$PI/lock.mjs" release "$DATA" "$CANDIDATE_SHA256" < "$KEYFILE"
```

Only the trusted host gets the released data. Give each guest just its
numbered log, task, target runtime and relevant extension. A refreshed GitHub
query can differ from the historical cache, but the local encrypted records
and the receipt preserve the original selection.

## Verify the release before a final pair

From the Pi example directory, run the configuration generator with the
selected candidate digest. Keep a separate trusted copy of the original
receipt hash, and compare against it before generating a config or accepting
a replay.

```sh
shasum -a 256 "$DATA/receipt.json"
node config.mjs "$DATA" "$PI_NODE_MODULES" "$HELPER_DIR" final "$CANDIDATE_SHA256"
```

The final generator checks the selected extension file against that digest
and the proposal in `release.json`. It reads the ordered case list in
`final.json`, each numbered source with its metadata and private rubric, and
`selection-audit.json`, then reconstructs the original freeze commitment from
those files and the receipt's development hashes, task and verifier. Any
change to that commitment, the local task or the verifier stops
configuration, so preserve the generated rubric files byte for byte. These
local checks depend on the curator's trusted receipt and independent record
of candidate selection, and they can't detect coordinated replacement of
every trust anchor.

## Independent replay

```sh
node blind.mjs "$BUNDLE/comparison.json" > "$DATA/review.json"
node recompute.mjs "$BUNDLE" "$DATA"
```

Review the deduplicated cards from the first command against the numbered
source before seeing which version answered. Record semantic disagreements
separately and keep the frozen scores. The second command checks the
checksum and independently recomputes the paired gate, totals, repository
bootstrap, largest-source sensitivity and decision from the attempts. With
DATA it also checks the label and grader hashes and reruns the local Pi
grader. On the final split it first reconstructs the same commitment and
checks the manifest's order, case IDs, groups, sources, rubric digests, task,
verifier and candidate hash, including cases with no completed attempts.
Replay uses the archived candidate digest, so the extension can be edited
later. Omit DATA to recompute from the recorded grades on another
integration.

A paired series must bind both exact run IDs and the candidate source hash in
both manifests. Older final comparisons without that association can still
show regressions, rejection or an inconclusive result, but a positive final
decision requires the paired series. Provider runs on development data alone
can't earn approval, and fixture successes are only illustrative.

The script never runs code supplied in the bundle, and it supplements the
CLI's bundle checks. Consistent files can't prove that a live run actually
occurred.
