# Reproduce a CI diagnosis check

Use Node 24 in this directory. The first command grades an original synthetic
control offline. Its simulated read and request exercise the verifier only.
The second command runs the negative controls and independent arithmetic tests.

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

The fetch step needs internet and an authenticated GitHub CLI on the trusted
host. It checks the raw SHA-256 pins in [dev-sources.json](dev-sources.json),
including cached bytes. GitHub Actions logs expire. Retain the cache privately
for offline use, including `mocha.meta.json`. A missing or changed log blocks
reconstruction. Replacing it would define a new benchmark.

Seven cases use [PatchRail's frozen archive](https://github.com/patchrail/patchrail/tree/c2bba6cb62906880831049676c8d4cc54a33eb20/examples/real-world).
The archive identifies failed runs. Original step metadata for these archived
excerpts was not independently recovered. Jellyfin has a passing suite after
a compilation error. Containerd includes distracting resource messages.
Grafana repeats one call-signature error. Express and React are short.
Phoenix needs four failing tests. Signal is intentionally cut after line 5.
Mocha is a complete public job with a successful formatting check and
nonfatal dependency warnings. Neither the archive README nor expected answers
belong in the guest. Jellyfin pilot and timing-rehearsal calls are excluded.

## What the verifier means

[task.txt](task.txt) asks for extractive diagnoses. Each quote is part of the
claim. For a case, all entries of `labels.facts` are mandatory. Each fact
accepts any listed pair of a 1-based source line and a verbatim substring.
For example, a synthetic row can support both a named test and a discrepancy.

```json
{"outcome":"failed","facts":[
  {"name":"target","any":[[3,"test_empty_basket"]]},
  {"name":"failure","any":[[3,"expected 0, got 1"]]}
]}
```

- **Correct** means the expected outcome and every required literal appear in
  the structured answer. It ignores exposure and location.
- **Citations** requires every fact on its accepted line, every quote verbatim
  and relevant, and the complete numbered source line in a successful read
  or grep result and the recorded model request for that tool ID. A truncated
  grep hit alone does not count. Reference links can include an exposed but
  irrelevant quote so a reviewer can see why the answer failed.
- **Format** requires bare JSON and 4–320 characters per quote. A JSON code
  fence can fail format while preserving an otherwise verifiable diagnosis.
  Unknown fields, duplicate keys and ambiguous responses cannot be graded as
  correct. The checker does not judge arbitrary prose.
- **Unsupported** conservatively flags any nonempty answer with invalid or
  incomplete citations, or a wrong affirmative outcome. An insufficient
  answer is an abstention. The flag includes possible false negatives such
  as a useful extra quote outside the rubric. It is not a count of proven
  hallucinations. Review disagreements blind and keep the frozen scores.

The runner requires correct, supported citations and no unsupported flag.
It separately checks settlement, tool IDs and trace integrity. The grader
cannot authenticate the recorder by itself. See the [decision rules](../../docs/experiments/protocol.md).

## Holdout acquisition and custody

An independent curator used the fixed lists in [collect.mjs](collect.mjs)
on public GitHub Actions runs created 2026-11-15 through 2026-12-10. The
window predates the four feasibility job probes. The candidate pool was
bounded to the first 25 runs per status and repository. Ascending SHA-256 of
`lab-ci-v1/` plus run ID selects at most five. Only first attempts in public
repositories qualify. From the first 100 jobs per run, the first in the same
seeded order by job ID must have the requested conclusion and a matching step.
Raw logs must be 500–85,000 bytes. Collection retains up to two per repository.

Of 60 repository queries, 58 produced audit records. Among 200 run decisions,
10 failed the attempt/public check, 42 lacked an eligible job, 84 failed size,
and 64 logs from 36 repositories entered the pool. The 28 second jobs were
set aside. The curator chose 16 first jobs before scoring, with distinct
repositories, revisions, job URLs and raw hashes. The other 20 repositories
were unused. The final choice was purposive across diagnostic types, sizes,
clear step evidence and different workflows, excluding mirrored incidents
and recurring failure patterns. This is a small convenience sample. No model
outcomes informed selection. The curated split contains 12 failed jobs, two
successful jobs and two deliberately truncated prefixes from other failed
jobs. Report those cutoffs separately from natural failures. A second
reviewer checked the cutoff excerpts and successful summaries, plus the
development Signal and containerd controls. This was not a full second
annotation of all logs.

To collect a **new** workload, run the following outside the repository from
a private empty directory. Set PI to the absolute example directory. Supply a
random 32-byte hex key via protected stdin from the curator's separate store.
Keep both agent and patch author away from this store and all private data.
A shared account alone cannot enforce the separation.

```sh
node "$PI/collect.mjs" failure 0 50 < "$KEYFILE"
node "$PI/collect.mjs" healthy 0 10 < "$KEYFILE"
```

The cache contains AES-256-GCM records with independent nonces. A curator
uses `open(file,key)` from collect.mjs to inspect each selected job's step
conclusions and original evidence. Decode `raw` from base64 and call
`prepare(bytes,cutoff)` for numbered text. Preserve original hashes, source
URLs, sizes and edit records. The line map is 1-based identity after newline
normalization. A cutoff is the inclusive last retained line. Sanitization
removes ANSI escapes, strips controls, masks email and recognizable token
patterns, and removes URL queries. Inspect residual content before sharing.
These rules cannot certify anonymity or grant redistribution rights.

Use `seal("selection.bin",key,{selection,candidates})` in the curator process.
Each selection entry has `file` (encrypted cache filename), optional `cutoff`
and `labels` as above. The candidates array contains each repository's
decrypted event ledger. Keep labels and raw data out of Git. The freeze step
checks all 24 reference answers with simulated full exposure, checks
uniqueness, orders final cases by salted URL hash and writes an encrypted
holdout and a public commitment. Record the receipt digest separately.

```sh
node "$PI/lock.mjs" freeze "$DATA" < "$KEYFILE"
```

After the patch author records a candidate hash and stops tuning, the curator
checks the hash against the selected file and records that decision. The
release command validates the receipt and records the supplied hash. It
cannot independently establish that the author has finished tuning.

```sh
node "$PI/lock.mjs" release "$DATA" "$CANDIDATE_SHA256" < "$KEYFILE"
```

Only the trusted host gets the released data. Give each guest just its
numbered log, task, target runtime and relevant extension. A refreshed GitHub
query can differ from the historical cache. Local encrypted records and
the receipt preserve the original selection.

## Verify the release before a final pair

From the Pi example directory run the configuration generator with the
selected candidate digest. Keep a separate trusted copy of the original
receipt hash and compare it before generating a config or accepting a replay.

```sh
shasum -a 256 "$DATA/receipt.json"
node config.mjs "$DATA" "$PI_NODE_MODULES" "$HELPER_DIR" final "$CANDIDATE_SHA256"
```

The final generator checks the selected extension file against that digest
and the proposal in `release.json`. It reads the ordered case list in
`final.json`, each numbered source, its metadata and private rubric, and
`selection-audit.json`. It reconstructs the original freeze commitment using
those files and the receipt's development hashes, task and verifier. Changes
to that commitment, the local task or the verifier stop configuration.
Preserve generated rubric files byte for byte. These local checks depend on
the curator's trusted receipt and independent record of candidate selection.
They cannot detect coordinated replacement of every trust anchor.

## Independent replay

```sh
node blind.mjs "$BUNDLE/comparison.json" > "$DATA/review.json"
node recompute.mjs "$BUNDLE" "$DATA"
```

Review the deduplicated cards against numbered source before seeing which
arm answered. Record semantic disagreements separately. The second command
checks the checksum and independently recomputes the paired gate, totals,
repository bootstrap, largest-source sensitivity and decision from attempts.
With DATA it also checks label and grader hashes and reruns the local Pi
grader. On the final split it first reconstructs the same commitment and
checks the manifest's order, case IDs, groups, sources, rubric digests, task,
verifier and candidate hash. This includes cases with no completed attempts.
Replay uses the archived candidate digest, so the extension can be edited
later. Omit DATA to recompute from recorded grades on another integration.

A paired series must bind both exact run IDs and the candidate source hash
in both manifests. Older final comparisons without that association can
still show regressions, rejection or an inconclusive result. A positive
final decision requires the paired series. Provider runs on development
data alone cannot earn approval. Fixture successes are illustrative.

The script never runs code supplied in the bundle. It supplements the CLI's
bundle checks. Consistent files cannot prove a live run actually occurred.
