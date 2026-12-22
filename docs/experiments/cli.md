# Check an agent change locally

Run two versions of an agent on the same tasks, inspect the source behind each answer, and keep the comparison even when the change fails. Agent Lab needs Node 24. Help, the demo, inspection and bundle replay need no model, credentials, server, Docker or database.

Start with the [local beta](beta.md) or [setup](setup.md), then follow the [versioned workflow](iteration.md). Run `agent-lab setup --skills` to connect a supported project and install both coding agent recipes locally. The [decision guide](decisions.md) explains why a promising comparison can still be held for review.

The fastest start is `npm run demo` in a fresh checkout with Node 24 and npm. It installs the locked CLI build tools with scripts disabled, builds the portable executable and writes an offline HTML report. Open the printed file. A repeat run keeps existing reports.

For the full development workspace, run `pnpm install --frozen-lockfile` with pnpm 12.10.1. To use the CLI directly, run `export PATH="$PWD/bin:$PATH"` from the checkout root, then run `agent-lab --help` from your target directory. This launcher uses the checkout's Node, keeps data in the target directory and installs skills only, so build the single file to install the CLI and skills into another project.

## Use a single file

For a CLI-only build, use Node 24 and npm at the root of a fresh checkout.

```sh
npm ci --prefix packages/cli --ignore-scripts --no-audit --no-fund
npm run --prefix packages/cli build
lab="$PWD/packages/cli/dist/agent-lab.mjs"
node "$lab" --version
```

In a full pnpm workspace, use `pnpm build:cli` instead. Copy the trusted `packages/cli/dist/agent-lab.mjs` executable to the target directory and review `node ./agent-lab.mjs install --preview` before running `node ./agent-lab.mjs install`. The file includes the demo, guide, skills and example files, and needs no npm install or account. In the examples below, substitute `node ./agent-lab.mjs` for `agent-lab`. After installation, the project copy is available as `node .agent-lab/bin/agent-lab.mjs`.

### Inspect tool usage

`usage` compares token use by model call and finds the trials that changed most.

```sh
node "$lab" demo --framework vercel-ai --out ci.html --bundle study
node "$lab" usage study/efficiency/validation
node "$lab" usage study/reliability/validation --json
```

For project runs, pass `BASE_ID CANDIDATE_ID` instead of the bundle path. Look for changes after the tool call: in the first study, first calls stayed at 4,370 tokens while later calls fell from 18,150 to 6,520. Totals include failed attempts, retries and cached tokens, and prices and cache discounts depend on the provider. A trace with only totals can't be broken down by call, and missing usage or incomplete scoring prevents a percentage comparison.

The text output ranks the five largest changes, and the JSON includes every trial with its case identifier. Use `share BUNDLE` for aggregate counts and `gate` for a pass or fail decision.

### Upgrade an existing project

Run the new trusted executable from the target project root. Save it outside `.agent-lab/bin` so the installer can back up the old one. No network or registry is needed.

```sh
node "$lab" install --preview
node "$lab" install --upgrade
node .agent-lab/bin/agent-lab.mjs --version
```

The preview lists each file to create, replace or leave unchanged, and writes nothing, even with `--upgrade`. Plain `install` refuses to overwrite files that differ. With `--upgrade`, Agent Lab saves an exact copy of each file it will replace under `.agent-lab/backups/`, at the same project-relative path and including local edits, before it updates the local CLI and the two skills. Reapply any edits you want to keep, then reload the coding agent's skills. Repeating the same upgrade creates no additional backup.

Updates are atomic per file, so if an upgrade is interrupted, check the backup and preview again. Runs, setups and version history are never migrated or deleted. For an older project, review its existing adapters with `doctor --config FILE`, because previously generated code that differs from the current templates can require explicit approval. After recording an acceptance, use the updated executable to read history.

### Uninstall a project copy

Use the same trusted executable that installed the project. Run `node "$lab" uninstall` to preview which files still match, then, after review, run `node "$lab" uninstall --apply DIGEST` with the displayed digest. Matching skills and the local executable move into a project backup, while edited skills, experiments and earlier backups stay in place. Reload the coding agent's skills. This doesn't remove an npm dependency.

## Start from the local package

With Node 24, put the trusted tarball from the release rehearsal in an empty project and run these commands once. With the absolute bin directory on PATH, the executable keeps working after you change directories.

```sh
npm install --offline --ignore-scripts --no-audit --no-fund ./agent-lab.tgz
export PATH="$PWD/node_modules/.bin:$PATH"
agent-lab demo --out demo.html
```

Open `demo.html` in a browser. If the package is already installed, continue at [Run the second integration](#run-the-second-integration).

## Build the package from a checkout

Start at the root of a fresh checkout with Node 24 and npm. The package is local and unpublished. On macOS and Linux, the release checker inspects the archive, including every filename and required notice.

```sh
npm ci --prefix packages/cli --ignore-scripts --no-audit --no-fund
project=$(mktemp -d)
node scripts/release/prepare.mjs "$project/package"
cd "$project"
npm install --offline --ignore-scripts --no-audit --no-fund ./package/agent-lab.tgz
export PATH="$PWD/node_modules/.bin:$PATH"
agent-lab demo --out demo.html
agent-lab guide
```

Open `demo.html` in a browser, or run `open demo.html` on macOS. The demo replays a recorded bad patch that cut usage from 83 to 40 units but reduced verified answers from 2/2 to 1/2. The units are synthetic whitespace counts, and the demo made no model calls. Each output needs an unused path.

Before running a custom project, check it with `agent-lab doctor --config lab.json` from a verified copy of the CLI kept outside that project, and read `agent-lab guide trust` to review its host code, dependencies and permissions. Never copy an approval digest from an untrusted project.

## Run the second integration

The example runs a warehouse log reader and a separate trusted verifier. On macOS it uses sandbox-exec. On Linux, start Docker and run `docker pull node@sha256:a5f4366e834695d5f363b920c104953a535d3a9864d1bdf74566a0ebe01daee5` once before the first run. Keep the same working directory for commands that use local IDs.

```sh
agent-lab init warehouse
cd warehouse
agent-lab doctor --config lab.json
agent-lab pair --json > good.json
node -p 'require("./good.json").result.verdict'
```

The baseline reads all records, and the candidate filters free-form notes while preserving STATE transitions. Both should verify both cases. The verdict is `illustrative` because these are synthetic units, and self-reported instrumented counts can't authorize a real change either: only a trusted provider adapter can earn `ship`. Now challenge the result with a deliberately bad patch that reads only the last line.

```sh
cp candidate.mjs filtered.mjs
cp bad.mjs candidate.mjs
node -e 'const p=require("./lab.json");p.hypothesis="Keep only the final log line. Deliberately bad control.";require("fs").writeFileSync("bad-config.json",JSON.stringify(p))'
bad_exit=0
agent-lab pair --config bad-config.json --json > bad.json || bad_exit=$?
test "$bad_exit" = 1
```

Expect exit 1. The return case ends in a misleading note, so the agent loses the evidence for the refund. Keep this run: get its two IDs from the JSON, then inspect and export it.

```sh
base=$(node -p 'require("./bad.json").result.base.manifest.id')
candidate=$(node -p 'require("./bad.json").result.candidate.manifest.id')
agent-lab inspect "$candidate" --case return
agent-lab export "$base" "$candidate" --out evidence
agent-lab verify-bundle evidence
agent-lab report evidence --out report.html
cp filtered.mjs candidate.mjs
```

Verification checks integrity and recomputes the decision, so a bundle containing a regression can still verify. Keep the original trusted artifacts for comparison, because local checksums alone can't authenticate the producer. Before sharing, review the source, diff, answers, tool results and paths, since both the JSON and the HTML can contain sensitive data. Never publish the private `.agent-lab/` directory.

## Connect your own process

Start from a new `agent-lab init my-test` and replace the two standalone Node modules, numbered text fixtures, expected labels and trusted verifier in that directory. Edit the generated `lab.json` and keep paths relative to it; no Agent Lab source changes are needed. Each version runs a fresh single-file Node ESM program with built-in modules in the sandbox, so bundle external dependencies first. The example targets a deterministic local tool. An agent that needs network access or a model needs a separately reviewed runtime adapter.

* Set `version` to 1 and supply a shared `task`, `timeoutMs`, `trials` and optional integer `seed`. Set `base`, `candidate` and `verifier` to the module paths, write the intended change in `hypothesis`, and preserve the baseline.
* Use `measurement: "fixture"` for synthetic counts or `"instrumented"` for measured process usage. The process reports its own events, so Agent Lab can't use them to confirm what reached a model, and tool references show returned evidence only.
* Give each case a unique `id`, a `group` for related tasks, a `split`, a `source` file and a separate `labels` JSON file. Number every source line from `L0001 ` with a space before the text. Keep labels away from the guest and the patch author, and use development cases during tuning. Review grader and adapter code before running doctor or an experiment, and treat untrusted outputs as data in all host code.

Final evaluation requires `pair --split final` and a top-level `lock` with the selected candidate's SHA-256, and single-version `run` is disabled for this split. Use disjoint case IDs and sources across splits, and keep each bundle below 128 MiB.

The guest reads one JSON object `{source, task}` on stdin and emits one JSON object per stdout line: tool results with unique IDs, then exactly one final event. Use stderr for diagnostics. For example:

```jsonl
{"type":"tool","id":"scan","name":"read","args":{},"result":"L0001 STATE packed","error":false}
{"type":"final","answer":"L0001 STATE packed","calls":0,"usage":null}
```

When measured, usage has integer `input`, `output`, `cacheRead`, `cacheWrite` and `totalTokens` equal to their sum. Missing usage is null and prevents a savings claim. Set `calls` to the model call count.

A trusted provider adapter can record files supplied before the first model call. Prefix the event stream with one `context ID` per file, in the same order as the initial records in `tools`. For example, a single request with an attached file and no tool calls can include these fields:

```json
{
  "events": ["context lock", "assistant stop", "settled"],
  "tools": [{"id":"lock","name":"attachment","args":{"file":"uv.lock"},"result":"L0001 version = 1","sent":"L0001 version = 1","error":false}]
}
```

Keep the original input in the case source. Capture the file actually attached to the agent in `result` and the observed request text in `sent`. Both must be nonempty, and by default each must contain the full numbered line for every reference. A reference to an attachment shows verifier-linked evidence but doesn't establish that the model cited the file. Context records never count as tool calls or fulfill an `assistant toolUse` request, and a real tool named `attachment` still uses a `tool ID` event.

For an unnumbered attachment, a trusted provider can set `args.sourceLines`, with one entry per row of `result` after removing one optional trailing LF and splitting on LF. The entire `sent` string must equal `result`. Each positive integer maps the row to the exact source text after removing its numbered prefix, and the numbers must strictly increase. Use `null` for an inserted notice: `[2, null, 5]` retains source lines 2 and 5 with a notice between them. At least one row must be mapped, and only mapped rows can support references, even if a notice contains a numbered source line.

The trusted verifier reads one JSON object `{source, labels, answer, tools}` from stdin and emits one JSON grade. Check the actual target and outcome against independent expectations, then verify citations separately: a genuine quote attached to the wrong failure must fail. The fixture grader expects `labels.state` and `labels.line`, so replace that logic for your domain.

```json
{
  "correct": true, "citations": true, "format": true,
  "unsupported": false, "abstained": false,
  "checks": [{"name":"state","pass":true,"detail":"Latest state matched"}],
  "refs": [{"line":1,"quote":"STATE packed","toolId":"scan"}]
}
```

## How to read the verdict

Choose the objective before running, because it's part of the experiment identity. A verified answer is correct, has supported citations and makes no unsupported claim. Format is reported separately. A gain elsewhere can hide one failed repeat, so check the paired losses too.

### Default objective: reduce model usage

Agent Lab divides total reported tokens, including unsuccessful answers, by the number of verified results in each version. Savings measure the reduction in that ratio.

* `ship` requires a locked pair on the final split, trusted provider measurements, complete coverage, at least 25% fewer tokens per verified result, a positive lower bound on the exploratory 95% interval, no task losing verified results and no new unsupported claims within matched pairs. It still requires human review. A synthetic example meeting those conditions yields `illustrative`, which applies only to its synthetic workload.
* `trade-off` means positive observed savings came with a task regression or a newly unsupported answer. `reject` includes gains below 25% and regressions with no demonstrated saving.
* `inconclusive` covers broken collection and cases where the evidence can't support a positive verdict, such as an unstable interval. A missing token count is unknown and zero verified results leave the ratio undefined, so neither can justify adoption.

Uncertainty estimates keep each group's repeats together. The [estimator](decisions.md#how-the-estimates-are-calculated) uses exact probabilities for small studies and deterministic resampling for larger ones, and reordering cases doesn't change the assessment. Treat uncertainty from small samples as exploratory: their results can change substantially when the largest source is omitted, and the offline report includes that sensitivity check.

### Optional objective: increase reliability

Set the top-level config field `"objective": "reliability"` when the goal is to make more answers verifiable within a fixed cost and time budget. For example, improving from 10 to 12 verified answers out of 20 is a 20% relative gain and a 10 percentage point increase in the verified rate. The report shows both units and still lists token savings per verified answer as a secondary metric.

* Adoption requires at least 20% more verified answers and a positive lower bound for the change in verified rate, using the same group resampling. It also requires a positive baseline, complete matched trials, no lost verified pair, no case regression and no drop in total correct answers.
* Unsupported answers must decrease or stay at zero, and any new unsupported answer within a matched pair blocks adoption. Total elapsed time and total model tokens, including all attempts, may each increase by at most 10%. A timeout, missing usage or zero resource denominator prevents approval.
* A gain that comes with a quality regression is a trade-off. Without a regression, a gain below 20% is rejected, and a larger gain that goes over the 10% token or time limit is a trade-off. An uncertain interval can't establish a win. As with the default, only a locked final pair with provider measurements can earn `ship`.

A trusted recorder may capture the original `providerAnswer` alongside the delivered `answer`, so bundles may contain both texts. Review changes with `inspect ID --case NAME` or the HTML report, and verify what the adapter permits before trusting a postprocessed result.

## Operate and recover

Set limits on `start`, `run`, `pair`, `iterate`, `gate --config` or `verify-fix --run` before collecting evidence.

* `--max-attempts 16` rejects a larger plan before any trials run: four selected cases × two trials × two versions use all 16 slots. A resume checks the full plan, including completed slots. `verify-fix --run` requires this flag.
* `--max-tokens 12000` requires a trusted provider recorder. Agent Lab checks recorded usage across both versions before starting another attempt, so a single attempt, including retries, can cross the threshold. Missing usage stops further budgeted attempts. This doesn't limit spending inside an adapter, preload or tool, so set separate provider limits for paid work.
* Resume with the approved total, including tokens already spent, and get approval before increasing it. `iterate` inherits its last total. For other token-limited runs, repeat `--max-tokens N` explicitly with `--resume ID`. A paused `start` resumes through `run --variant base` for a single version or `iterate` for a pair. For a live gate, keep the same config and candidate, and choose a fresh output path if the previous JUnit file exists.

On a laptop, plug in before a long local experiment. On macOS, you can prefix the command with `caffeinate -i` to prevent idle sleep while it runs, though closing the lid or a power or thermal event can still suspend the computer. To stop cleanly, start `pair` or `run` with `--pause-file PAUSE`, then create the file with `touch PAUSE` when you need to stop. Agent Lab finishes the current attempt and exits before starting another, and a partial series exits with code 2. Remove the file you created and use the printed resume command. A pause consumes no trial, but an interrupt or a system sleep during an active trial can lose that observation.

Timeouts count toward attempted work and remain in timing records, but only completed matched pairs count as wins, ties or losses, and a timeout blocks promotion. Review the failed run with `inspect` and the stopped version with `history`, then close it with `abandon` and a reason. Don't repeat an exposed final trial. Older version-1 efficiency bundles included timeouts in their pair counts. Verification checks the original checksum and accepts that summary only if it matches the earlier calculation exactly. Reports, decisions and exports recompute the original attempts under the current policy, which leaves timeouts unscored.

Use `dev` for tuning. After choosing a version, reserve separate unseen cases with `split` set to `final`, and set the top-level `lock` to the lowercase SHA-256 of the candidate file's exact bytes, for example the first field from `shasum -a 256 candidate.mjs`. Check with `agent-lab doctor --config lab.json --split final`, then run `agent-lab pair --config lab.json --split final`. Every new pair binds both run IDs and that candidate digest into each sealed manifest, so compare standalone development runs with each other, or the original two IDs from a pair. The host can't prove that an operator never saw or tuned against the final set.

* Run `agent-lab run --variant base --split dev --json` first, and inspect a run with `agent-lab inspect ID --case CASE --json`. The manifest keeps the numbered sources, and each attempt contains its answer, returned tools, references, elapsed time and usage. A null `sent` means model visibility is unconfirmed.
* Prefer `agent-lab pair --split dev` for a fresh interleaved comparison, and keep the IDs printed on stderr. Add `--jsonl` to encode progress as JSON lines. To resume, repeat the same command plus `--resume ID` with either ID, keeping inputs unchanged. Never discard failed attempts.
* Recompute with `agent-lab compare BASE_ID CANDIDATE_ID` or write `agent-lab report BASE_ID CANDIDATE_ID --out report.html`, using the two IDs from the printed next command or JSON. For a missing config, run `agent-lab doctor --config path/to/lab.json` from the original working directory. Without a config, doctor checks Node only. With one, it checks files without running the adapter or guest, and runtime availability is checked at execution. Failed collections include a working-directory-relative path to private diagnostics.

### Machine output

For `pair` and `compare`, the version 1 comparison retains its original `verdict` for exact bundle replay. When that verdict is `ship`, the stricter local selection rules can still return exit 1 or 2, and an eligible result appears as “Eligible for local review” in text. Use `decide` to read the full selection reasons. Only `iterate` automatically advances the version, and verifying or rendering a valid bundle can succeed even for a rejected proposal.

For aggregate counts with no case text, use `agent-lab share BUNDLE --json`. No command uploads these results, but full reports may contain sensitive information; see [privacy](privacy.md).

With `--json`, each experiment command writes a single UTF-8 object to stdout, and progress stays on stderr. The envelope has `version: 1`, `command`, `exitCode`, and either `result` or `error: {message, hint}`.

* Exit 0 means the requested operation succeeded.
* Exit 1 means a failed run check, rejected comparison or trade-off.
* Exit 2 means invalid input, setup or collection failure, or an inconclusive comparison.

| Command | Result |
| --- | --- |
| install | Project command, skills, detected frameworks, `preview`, `files` with actions and SHA-256 digests, `backup` path or null and suggested next step. |
| uninstall | Per-file plan, preview digest or backup path. |
| cases | Status, source hash, references, regression rows, counts and next action. |
| start | Setup and execution flag, plus either baseline diagnostics or the iteration result with report and bundle paths. |
| gate | Functional or release status, trial-level quality, source hashes and paired changes in `delta`, plus the independent local selection. |
| setup | Discovery, saved configuration, source drift, skills and a suggested next command. |
| diagnose | Failed and expensive attempts, usage, retries, unchanged attachments and an inspection command. |
| triage | Prioritized cases, individual findings, `focus`, trial counts and follow-up commands. See [triage](triage.md). |
| verify-fix | Targeted status, source hashes, required checks, separate development and validation results, problems and `needsDecision`. A plan adds estimated usage and attempts, and a paused run adds a resume ID. See [verify a repair](fixes.md). |
| iterate | Local version before and after, budget, preload, pending run, and decision with evidence and next step. |
| review | Offline preview of the current promoted version, with `needsDecision`, choices, totals and `release.status`. With `--out DIR`, it records acceptance and returns the draft paths. Exit 0 only means the review operation succeeded, so use `gate --release` in CI. |
| decide | Read-only decision with action, metrics, evidence, reasons and next step. |
| history | Verified versions with optional `acceptedAt`, iterations, selections, pending run, current version and outstanding review. |
| guide | Offline manual in `guide`. |
| run, inspect | Run with `manifest` and `attempts`. A focused inspect filters attempts and adds `focus`. |
| pair, compare | Comparison with `id`, `verdict`, `reasons`, `base`, `candidate`, `totals`, `expected`, `pairs`, `regressions`, `improvements`, `savings`, `interval` and `withoutLargest`. Savings are percentages. The optional `reliability` holds `gain`, `tokenChange` and `timeChange` in relative percent and `interval` in percentage points. Positive values mean an increase, and unknown values are null. |
| demo, report, verify-bundle | `recorded` marks the packaged demo, `comparison` holds the result, and `out` is present when writing HTML. The two-set `demo --framework openclaw` returns `repair` with both assessments, `credit` and an optional `bundle` directory. Its exit code reports whether the replay succeeded. |
| export, init | `{id,out}` or `{dir}`. |
| doctor | Node version. With a config, also static file checks, host access and planned attempts per version. |
| share | Verified aggregate metrics without prompts, answers, case identifiers or tool contents. |
| clean-logs | Preview of the raw logs eligible for removal. See [privacy](privacy.md) before applying cleanup. |

The installed package includes JSON Schema files in `node_modules/@mmarufov/agent-lab/dist/schema/` for config, grade, run, comparison and envelope. These describe structure, and runtime checks also enforce identities, arithmetic, citation support and trace integrity. The source contracts live in `packages/contracts/src/experiment.ts`.

## Codex and Claude Code

In a trusted target project, preview the files with `agent-lab install --preview` and apply the plan with `agent-lab install`. To install the recipes manually from the directory containing the installed package, review any existing skill first so you preserve it.

```sh
mkdir -p .agents/skills/agent-lab .claude/skills/agent-lab
cp -n node_modules/@mmarufov/agent-lab/dist/SKILL.md .agents/skills/agent-lab/
cp -n node_modules/@mmarufov/agent-lab/dist/SKILL.md .claude/skills/agent-lab/
```

Then ask the coding agent “Use Agent Lab to investigate token use, inspect a development trace, make one candidate change, and prove whether it helped without sacrificing accuracy.” Both recipe files are checked for equality, but recipe parity alone doesn't establish a live Claude Code run.

## Guardrails for scripts

Use `agent-lab gate --help` to read usage, and keep help separate from a comparison. For a bundle named `--help`, run `agent-lab gate --json -- --help`. In CI, require the expected comparison ID, command, status and exit code. A release gate evaluates the supplied evidence offline, and its `historyChecked: false` field means only the original project's local iteration history can establish whether other local runs used the final inputs.

Use distinct new paths for a report and a bundle, outside existing bundles, version history and individual runs. File destinations must name a file without a trailing slash. An export can still fail if space or permissions change during execution, but you can recover it from the saved IDs without repeating the experiment.

## Repository commands

`pnpm lab --help` also lists experimental ticket and database commands. Choose the namespace explicitly with `pnpm lab tickets compare UUID UUID --json` or `pnpm lab db evaluate latest --json`. Bare `pnpm lab init` still creates a database trial, so use `pnpm lab init DIR` for the process example. Existing UUID and latest lookups retain their original meanings. The packed CLI includes only the local experiment commands. Build checks use `pnpm test:cli` to pack and install into a temporary project. The package includes Zod and es-module-lexer; see `dist/ZOD-LICENSE.txt` and `THIRD_PARTY_NOTICES.md` for their licenses.
