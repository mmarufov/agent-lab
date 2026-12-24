# Check an agent change locally

Run two versions against the same tasks, inspect the source behind each answer, and keep the comparison even if the change fails. Node 24 is required. Help, demo, inspection and bundle replay need no model, credentials, server, Docker or database.

Start with the [local beta](beta.md) or [setup](setup.md), then follow the [versioned workflow](iteration.md). Run `agent-lab setup --skills` to connect supported projects and install both coding agent recipes locally. The [decision guide](decisions.md) explains why a promising comparison may still be held for review.

For the fastest start, run `npm run demo` in a fresh checkout with Node 24 and npm. It installs the locked CLI build tools with scripts disabled, builds the portable executable and writes an offline HTML report. Open the printed file. A repeat run preserves existing reports.

For the full development workspace, run `pnpm install --frozen-lockfile` with pnpm 12.10.1. To use the CLI directly, run `export PATH="$PWD/bin:$PATH"` from its root. Switch to your target directory and run `agent-lab --help`. This launcher uses the checkout's Node and keeps data in the target directory. To install the CLI and skills into another project, build the single file first. The source launcher installs skills only.

## Use a single file

For a CLI-only build in a fresh checkout, use Node 24 and npm at the repository root.

```sh
npm ci --prefix packages/cli --ignore-scripts --no-audit --no-fund
npm run --prefix packages/cli build
lab="$PWD/packages/cli/dist/agent-lab.mjs"
node "$lab" --version
```

In a full pnpm workspace, use `pnpm build:cli` instead. Copy the trusted `packages/cli/dist/agent-lab.mjs` executable to the target directory, then review `node ./agent-lab.mjs install --preview` before running `node ./agent-lab.mjs install`. The same file includes the demo, guide, skills and example files. It needs Node 24. There is no npm install or account step. Substitute `node ./agent-lab.mjs` for `agent-lab` in the examples below. After installation, the project copy is available as `node .agent-lab/bin/agent-lab.mjs`.

### Inspect tool usage

```sh
node "$lab" demo --framework vercel-ai --out ci.html --bundle study
node "$lab" usage study/efficiency/validation
node "$lab" usage study/reliability/validation --json
```

For project runs, pass `BASE_ID CANDIDATE_ID` instead of the bundle path. Look for changes after the tool call. In the first study, initial calls stayed at 4,370 tokens. Later calls fell from 18,150 to 6,520. Totals include failed attempts, retries and cached tokens. Prices and cache discounts depend on the provider. A trace with only totals cannot support a breakdown by call. Missing usage or incomplete scoring prevents a percentage comparison.

The command ranks the five largest changes. JSON includes all trials and their case identifiers. Use `share BUNDLE` for aggregate counts. Use `gate` for a pass or fail decision.

### Upgrade an existing project

Run your **new trusted executable** from the target project root. Save the new file outside `.agent-lab/bin` so the installer can back up the old one. No network or registry is needed.

```sh
node "$lab" install --preview
node "$lab" install --upgrade
node .agent-lab/bin/agent-lab.mjs --version
```

Preview lists each file to create, replace or leave unchanged. It writes nothing, even with `--upgrade`. Plain `install` refuses to overwrite different files. With `--upgrade`, Agent Lab saves an exact copy of each file it will replace under `.agent-lab/backups/` before updating the local CLI and the two skills. The backup preserves project-relative paths, including local edits. Reapply any edits you want to keep, then reload the coding agent's skills. Repeating the same upgrade creates no additional backup.

Updates are atomic per file. If interrupted, check the backup and preview again. The source launcher handles skills only. Runs, setups and version history are never migrated or deleted. For an older project, review its existing adapters with `doctor --config FILE`. Previously generated code can require explicit approval if it differs from the current templates. Use the updated executable to read history after recording an acceptance.

### Uninstall a project copy

Use the same trusted executable that installed this project. Run `node "$lab" uninstall` to preview which files still match. After review, run `node "$lab" uninstall --apply DIGEST` with the displayed digest. Matching skills and the local executable move into a project backup. Edited skills, experiments and earlier backups remain in place. Reload the coding agent's skills. This does not remove an npm dependency.

## Start from the local package

With Node 24, put the trusted tarball from the release rehearsal in an empty project and run the following commands once. Keeping the absolute bin directory on PATH makes the executable available after changing directories.

```sh
npm install --offline --ignore-scripts --no-audit --no-fund ./agent-lab.tgz
export PATH="$PWD/node_modules/.bin:$PATH"
agent-lab demo --out demo.html
```

Open `demo.html` in a browser. Continue at **Run the second integration** if you already installed it.

## Build the package from a checkout

With Node 24 and npm, start in a fresh checkout at the repository root. The package is local and unpublished. On macOS and Linux the release checker inspects the archive, including every filename and required notice.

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

Open `demo.html` in a browser. On macOS use `open demo.html`. The demo replays a recorded bad patch. It cut synthetic usage from 83 to 40 units while reducing verified answers from 2/2 to 1/2. Its usage counts are synthetic whitespace units and it made no model calls. Each output needs an unused path.

Before executing a custom project, use a verified external copy of the CLI for `agent-lab doctor --config lab.json`. Read `agent-lab guide trust` to review its host code, dependencies and permissions. Never copy an approval digest from an untrusted project.

## Run the second integration

The example executes a warehouse log reader and a separate trusted verifier. On macOS it uses sandbox-exec. On Linux start Docker and run `docker pull node@sha256:a5f4366e834695d5f363b920c104953a535d3a9864d1bdf74566a0ebe01daee5` once before execution. Keep the same working directory for commands that use local IDs.

```sh
agent-lab init warehouse
cd warehouse
agent-lab doctor --config lab.json
agent-lab pair --json > good.json
node -p 'require("./good.json").result.verdict'
```

The baseline reads all records. The candidate filters free-form notes while preserving STATE transitions. Both should verify both cases. The verdict is `illustrative` because these are synthetic units. Self-reported instrumented counts cannot authorize a real change either. Only a trusted provider adapter can earn `ship`. Challenge the result with a deliberately bad patch that reads only the last line.

```sh
cp candidate.mjs filtered.mjs
cp bad.mjs candidate.mjs
node -e 'const p=require("./lab.json");p.hypothesis="Keep only the final log line. Deliberately bad control.";require("fs").writeFileSync("bad-config.json",JSON.stringify(p))'
bad_exit=0
agent-lab pair --config bad-config.json --json > bad.json || bad_exit=$?
test "$bad_exit" = 1
```

Expect exit **1**. The return case ends in a misleading note and the agent loses the evidence for the refund. Keep this run. Get its two IDs from the JSON, then inspect and export.

```sh
base=$(node -p 'require("./bad.json").result.base.manifest.id')
candidate=$(node -p 'require("./bad.json").result.candidate.manifest.id')
agent-lab inspect "$candidate" --case return
agent-lab export "$base" "$candidate" --out evidence
agent-lab verify-bundle evidence
agent-lab report evidence --out report.html
cp filtered.mjs candidate.mjs
```

Verification checks integrity and recomputes the decision. A bundle containing a regression can verify successfully. Keep the original trusted artifacts for comparison. Local checksums alone cannot authenticate the producer. Review source, diff, answers, tool results and paths before sharing. Both JSON and HTML can contain sensitive data. Never publish the private `.agent-lab/` directory.

## Connect your own process

Start from a new `agent-lab init my-test`. Replace the two standalone Node modules, numbered text fixtures, expected labels and trusted verifier in that directory. Edit the generated `lab.json` and keep paths relative to it. No Agent Lab source changes are needed. Each arm runs a fresh single-file Node ESM program with built-in modules in the sandbox. Bundle external dependencies first. The example targets a deterministic local tool. An agent requiring network access or a model needs a separately reviewed runtime adapter.

* Set `version` to 1, supply a shared `task`, `timeoutMs`, `trials`, and optional integer `seed`. Set `base`, `candidate` and `verifier` to the module paths. Write the intended change in `hypothesis`. Preserve the baseline.
* Use `measurement: "fixture"` for synthetic counts or `"instrumented"` for measured process usage. A process reports its own events. Agent Lab cannot confirm what reached a model from these events. Tool references show returned evidence only.
* Give each case a unique `id`, `group` for related tasks, `split`, `source` file and separate `labels` JSON file. Number every source line from `L0001 ` with a space before the text. Keep labels away from the guest and patch author. Use development cases during tuning. Review grader and adapter code before doctor or execution. Treat untrusted outputs as data in all host code.

Final evaluation requires `pair --split final` and a top-level `lock` with the selected candidate SHA-256. Single-arm `run` is disabled for this split. Use disjoint case IDs and sources across splits. Keep each bundle below 128 MiB.

The guest reads one JSON object `{source, task}` on stdin. Emit one JSON object per stdout line. Use unique IDs for tool results, then exactly one final event. Use stderr for diagnostics. Here is a protocol illustration.

```jsonl
{"type":"tool","id":"scan","name":"read","args":{},"result":"L0001 STATE packed","error":false}
{"type":"final","answer":"L0001 STATE packed","calls":0,"usage":null}
```

When measured, usage has integer `input`, `output`, `cacheRead`, `cacheWrite` and `totalTokens` equal to their sum. Missing usage is null and prevents a savings claim. Set `calls` to the model call count.

A trusted provider adapter can record files supplied before the first model call. Prefix the event stream with one `context ID` per file, in the same order as the initial records in `tools`. For example, a single request with an attached file and no tool calls can include these fields.

```json
{
  "events": ["context lock", "assistant stop", "settled"],
  "tools": [{"id":"lock","name":"attachment","args":{"file":"uv.lock"},"result":"L0001 version = 1","sent":"L0001 version = 1","error":false}]
}
```

Keep the original input in the case source. Capture the file actually attached to the agent in `result` and the observed request text in `sent`. Both must be nonempty. By default each must contain the full numbered line for every reference. A reference to an attachment shows verifier-linked evidence. It does not establish that the model cited the file. Context records never count as tool calls or fulfill an `assistant toolUse` request. A real tool named `attachment` still uses a `tool ID` event.

For an unnumbered attachment, a trusted provider can set `args.sourceLines`. Use one entry per row of `result`, removing one optional trailing LF before splitting on LF. The entire `sent` string must equal `result`. Each positive integer maps the row to the exact source text after removing its numbered prefix. Numbers must strictly increase. Use `null` for an inserted notice. For example, `[2, null, 5]` retains source lines 2 and 5 with a notice between them. At least one row must be mapped. Only mapped rows can support references, even if a notice contains a numbered source line.

The trusted verifier reads one JSON object `{source, labels, answer, tools}` from stdin and emits one JSON grade. Check the actual target and outcome against independent expectations, then verify citations separately. A genuine quote attached to the wrong failure must fail. The fixture grader expects `labels.state` and `labels.line`. Replace that logic for your domain.

```json
{
  "correct": true, "citations": true, "format": true,
  "unsupported": false, "abstained": false,
  "checks": [{"name":"state","pass":true,"detail":"Latest state matched"}],
  "refs": [{"line":1,"quote":"STATE packed","toolId":"scan"}]
}
```

## How to read the verdict

Choose the objective before running. It is part of the experiment identity. A verified answer is correct, has supported citations and has no unsupported claim. Format is reported separately. One failed repeat can be hidden by a gain elsewhere, so check the paired losses too.

### Default objective • reduce model usage

Divide total reported tokens, including unsuccessful answers, by the number of verified results in each arm. Savings measure the reduction in that ratio.

* `ship` requires a locked pair on the final split, trusted provider measurements, complete coverage, at least **25% fewer tokens per verified result**, a positive lower bound on the exploratory 95% interval, no task losing verified results and no new unsupported claims within matched pairs. It still requires human review. A synthetic example meeting those conditions yields `illustrative`.
* `trade-off` means positive observed savings came with a task regression or newly unsupported answer. `reject` includes gains below 25% and regressions with no demonstrated saving.
* `inconclusive` covers broken collection and cases where evidence cannot support a positive verdict, such as an unstable interval. A missing token count is unknown. Zero verified results leave the ratio undefined. Neither can justify adoption.

For uncertainty, each group's repeats stay together. The [estimator](decisions.md#how-the-estimates-are-calculated) uses exact probabilities for small studies and deterministic resampling for larger studies. Reordering cases does not change the assessment. Results in a small sample can change substantially when the largest source is omitted. The offline report includes that sensitivity check.

### Optional objective • increase reliability

Set the top-level config field `"objective": "reliability"` when the goal is to make more answers verifiable within a fixed cost and time budget. For example, improving from 10 to 12 verified answers out of 20 means a 20% relative gain and a 10 percentage point increase in the verified rate. The report shows both units. It still lists token savings per verified answer as a secondary metric.

* Require at least 20% more verified answers and a positive lower bound for the change in verified rate, using the same group resampling method. Require a positive baseline, complete matched trials, no lost verified pair, no case regression and no drop in total correct answers.
* Unsupported answers must decrease or stay at zero. Any new unsupported answer within a matched pair blocks adoption. Total elapsed time and total model tokens may each increase by at most 10%. Include all attempts. A timeout, missing usage or zero resource denominator prevents approval.
* A gain accompanied by a quality regression or excess overhead is a trade-off. A gain below target without such a trade-off is rejected. An uncertain interval cannot establish a win. As with the default, only a locked final pair with provider measurements can earn `ship`.

A trusted recorder may capture the original `providerAnswer` alongside the delivered `answer`. Use `inspect ID --case NAME` or the HTML report to review changes. Verify what the adapter permits before trusting a postprocessed result. Bundles may contain both texts.

## Operate and recover

Set limits on `start`, `run`, `pair`, `iterate`, `gate --config` or `verify-fix --run` before collecting evidence.

* `--max-attempts 16` rejects a larger plan before any trials run. Four selected cases × two trials × two versions use all 16 slots. A resume checks the full plan, including completed slots. `verify-fix --run` requires this flag.
* `--max-tokens 12000` requires a trusted provider recorder. Agent Lab checks recorded usage across both versions before starting another attempt. A single attempt, including retries, can cross the threshold. Missing usage stops further budgeted attempts. This does not limit spending inside an adapter, preload or tool. Set separate provider limits for paid work.
* Resume with the approved **total**, including tokens already spent. Get approval before increasing it. `iterate` inherits its last total. For other token-limited runs, repeat `--max-tokens N` explicitly with `--resume ID`. A paused `start` resumes through `run --variant base` for a single version or `iterate` for a pair. For a live gate, keep the same config and candidate, and choose a fresh output path if the previous JUnit file exists.

On a laptop, plug in before starting a long local experiment. On macOS you can prefix a long command with `caffeinate -i` to prevent idle sleep while it runs. Closing the lid or power and thermal events can still suspend the computer. For a clean stop, start `pair` or `run` with `--pause-file PAUSE`. Create the file with `touch PAUSE` when you need to stop. Agent Lab finishes the current attempt and exits before starting another. A partial series exits with code 2. Remove the file you created and use the printed resume command. A pause consumes no trial. An interrupt or a system sleep during an active trial can lose that observation.

Timeouts count toward attempted work and remain in timing records. Only completed matched pairs count as wins, ties or losses. A timeout blocks promotion. An unknown usage record also stops budgeted execution. Review the failed arm with `inspect` and the stopped version with `history`. Close it with `abandon` and a reason. Do not repeat an exposed final trial. Older version-1 efficiency bundles included timeouts in their pair counts. Verification checks the original checksum and accepts that summary only if it matches the earlier calculation exactly. Reports, decisions and exports recompute the current unscored-timeout policy from the original attempts.

Use `dev` for tuning. After choosing a version, reserve separate unseen cases with `split` set to `final`. Set the top-level `lock` to the lowercase SHA-256 of the candidate file's exact bytes, for example the first field from `shasum -a 256 candidate.mjs`. Check with `agent-lab doctor --config lab.json --split final`, then use `agent-lab pair --config lab.json --split final`. Every new pair binds both run IDs and that candidate digest in each sealed manifest. Compare standalone development runs with each other, or the original two IDs from a pair. The host cannot prove an operator never saw or tuned against the final set.

* Run `agent-lab run --variant base --split dev --json` first. Inspect a run with `agent-lab inspect ID --case CASE --json`. The manifest keeps the numbered sources. Each attempt contains its answer, returned tools, references, elapsed time and usage. A null `sent` means model visibility is unconfirmed.
* Prefer `agent-lab pair --split dev` for a fresh interleaved comparison. Keep IDs from stderr. Add `--jsonl` to encode progress as JSON lines. Resume with the same command plus `--resume ID` using either ID. Keep inputs unchanged. Never discard failed attempts.
* Recompute with `agent-lab compare BASE_ID CANDIDATE_ID` or write `agent-lab report BASE_ID CANDIDATE_ID --out report.html`. Use the two IDs from the printed next command or JSON. For a missing config, run `agent-lab doctor --config path/to/lab.json` from the original working directory. A bare doctor checks Node only. Config preflight checks files without running the adapter or guest. Runtime availability is checked at execution. Failed collections include a working-directory-relative path to private diagnostics.

### Machine output

For `pair` and `compare`, the version 1 comparison retains its original `verdict` for exact bundle replay. When that score is `ship`, the stricter local selection rules can still return exit 1 or 2. An eligible score appears as “Eligible for local review” in text. Use `decide` to read the full selection reasons. Only `iterate` automatically advances the version. Verifying or rendering a valid bundle can succeed even for a rejected proposal.

For aggregate counts with no case text, use `agent-lab share BUNDLE --json`. No command uploads these results. Full reports may contain sensitive information. See [privacy](privacy.md).

With `--json`, each experiment command writes a single UTF-8 object to stdout. The envelope has `version: 1`, `command`, `exitCode`, and either `result` or `error: {message, hint}`. Progress stays on stderr. Exit 0 means the requested operation succeeded. Exit 1 means a failed run check, rejected comparison or trade-off. Exit 2 means invalid input, setup or collection failure, or inconclusive comparison.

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
| verify-fix | Targeted status, source hashes, required checks, separate development and validation results, problems and `needsDecision`. A plan gives estimated usage and attempts. A paused run gives a resume ID. See [verify a repair](fixes.md). |
| iterate | Local version before and after, budget, preload, pending run, and decision including evidence and next step. |
| review | Offline preview of the current promoted version. Includes `needsDecision`, choices, totals and `release.status`. With `--out DIR`, records acceptance and returns the draft paths. Exit 0 means the review operation succeeded. Use `gate --release` in CI. |
| decide | Read-only decision with action, metrics, evidence, reasons and next step. |
| history | Verified versions with optional `acceptedAt`, iterations, selections, pending run, current version and outstanding review. |
| guide | Offline manual in `guide`. |
| run, inspect | Run with `manifest` and `attempts`. Focused inspect filters attempts and adds `focus`. |
| pair, compare | Comparison with `id`, `verdict`, `reasons`, `base`, `candidate`, `totals`, `expected`, `pairs`, `regressions`, `improvements`, `savings`, `interval` and `withoutLargest`. Savings are percentages. Optional `reliability` contains `gain`, `tokenChange`, `timeChange` in relative percent and `interval` in percentage points. Positive values mean an increase. Unknown values are null. |
| demo, report, verify-bundle | `recorded` marks the packaged demo, `comparison` holds the result and `out` is present when writing HTML. The two-set `demo --framework openclaw` returns `repair` with both assessments, `credit` and an optional `bundle` directory. Its exit code describes successful replay. |
| export, init | `{id,out}` or `{dir}`. |
| doctor | Node version. With a config, static file checks, host access and planned attempts per version. |
| share | Verified aggregate metrics without prompts, answers, case identifiers or tool contents. |
| clean-logs | Preview the raw logs eligible for removal. See [privacy](privacy.md) before applying cleanup. |

The installed package includes JSON Schema files in `node_modules/@mmarufov/agent-lab/dist/schema/` for config, grade, run, comparison and envelope. These describe structure. Runtime checks also enforce identities, arithmetic, citation support and trace integrity. The source contracts live in `packages/contracts/src/experiment.ts`. Compare total usage across all valid attempts divided by verified successes per arm. A verified result needs a correct answer, supported citations and no unsupported claims. Format is reported separately. Treat uncertainty from small samples as exploratory. A fixture verdict applies only to its synthetic workload.

## Codex and Claude Code

In a trusted target project, preview the files with `agent-lab install --preview` and use `agent-lab install` to apply the plan. To install the recipes manually from the directory containing the installed package, preserve any existing skill by reviewing it first.

```sh
mkdir -p .agents/skills/agent-lab .claude/skills/agent-lab
cp -n node_modules/@mmarufov/agent-lab/dist/SKILL.md .agents/skills/agent-lab/
cp -n node_modules/@mmarufov/agent-lab/dist/SKILL.md .claude/skills/agent-lab/
```

Ask the coding agent “Use Agent Lab to investigate token use, inspect a development trace, make one candidate change, and prove whether it helped without sacrificing accuracy.” Both recipe files are checked for equality. Recipe parity alone does not establish a live Claude Code run.

## Guardrails for scripts

Use `agent-lab gate --help` to read usage. Keep help separate from a comparison. For a bundle named `--help`, run `agent-lab gate --json -- --help`. In CI, require the expected comparison ID, command, status and exit code. A release gate evaluates the supplied evidence offline. Its `historyChecked: false` field means only the original project's local iteration history can establish whether other local runs used the final inputs.

Use distinct new paths for a report and a bundle. Put them outside existing bundles, version history and individual runs. File destinations must name a file without a trailing slash. An export can still fail if space or permissions change during execution. Recover it from the saved IDs without repeating the experiment.

## Repository commands

`pnpm lab --help` also lists experimental ticket and database commands. Choose the namespace explicitly with `pnpm lab tickets compare UUID UUID --json` or `pnpm lab db evaluate latest --json`. Bare `pnpm lab init` still creates a database trial. Use `pnpm lab init DIR` for the process example. Existing UUID and latest lookups retain their original meanings. The packed CLI includes only the local experiment commands. Build checks use `pnpm test:cli` to pack and install into a temporary project. The package includes Zod and es-module-lexer. See `dist/ZOD-LICENSE.txt` and `THIRD_PARTY_NOTICES.md` for their licenses.
