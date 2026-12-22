# Agent Lab CLI

Agent Lab tests a change to an AI agent against the original on the same
tasks. It shows which cases improved, which regressed, and which writes
changed even when the replies looked identical. Runs and evidence stay in your
project.

The CLI is a local beta.

## Run the standalone demo

You need Node.js 24. Verify the download against a trusted release first,
then run these from the extracted directory:

```sh
node agent-lab.mjs --version
node agent-lab.mjs demo --framework vercel-ai --out demo.html
```

Nothing gets installed and no model is needed. Open `demo.html` in a browser,
click **Reliability** and expand `pr-526`. The block decisions are right, but
the cited runs are wrong. To use the same file from another directory, set
`lab="$PWD/agent-lab.mjs"` in this shell.

## Install from a local tarball

If you have a verified tarball, install it in a fresh directory:

```sh
npm install --offline --ignore-scripts --no-audit --no-fund ./agent-lab.tgz
lab="$PWD/node_modules/@mmarufov/agent-lab/dist/agent-lab.mjs"
```

Check it with `node "$lab" --version`. The install also provides
`./node_modules/.bin/agent-lab`, but that path is relative, so use `$lab` if
you change directories.

## Try the CLI from source

From a fresh checkout with Node 24 and npm, run `npm run demo`. It installs
the pinned build tools, builds the CLI and writes an offline report. There's
no account, model or database to set up. The
[Vercel AI SDK experiment](https://github.com/mmarufov/agent-lab/tree/main/examples/vercel-ai)
explains which tool responses saved tokens and why two citations still failed.

```sh
lab="$PWD/packages/cli/dist/agent-lab.mjs"
node "$lab" demo --framework vercel-ai --bundle ci-study
node "$lab" usage ci-study/efficiency/validation
node "$lab" verify-bundle ci-study/reliability/validation
```

## Inspect a calendar repair

```sh
node "$lab" demo --framework openclaw --out results.html --bundle study
node "$lab" share study/development
```

`results.html` shows the fix and its separate validation. To look at the write
to an unchanged calendar time on `confirm-15`, run
`node "$lab" report study/development --out trials.html`. The example uses
fictional calendars and adapted
[SMCalFlow 2.0](https://microsoft.github.io/task_oriented_dialogue_as_dataflow_synthesis/)
data under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).
`study/README.md` covers the method, limitations and attribution.

## Connect a coding agent

Use the absolute `$lab` path from above or a verified standalone executable.
In a project you trust, preview the install first. It adds a project-local
copy of the CLI and matching Codex and Claude Code skills, and it doesn't run
your agent.

```sh
node "$lab" install --preview
node "$lab" install
node .agent-lab/bin/agent-lab.mjs guide beta
```

Reload your coding agent's skills, then ask it to compare a specific change,
show you any lost cases and wait for your decision.

To upgrade, run the new executable from outside the project copy with
`install --preview`, then `install --upgrade`, which backs up and replaces
changed files. To remove the project copy, run `uninstall` with the same
verified installer. On its own it only previews the removal. Review the plan,
then run `uninstall --apply DIGEST` with the digest it shows. Experiment
history stays in the project.

## Run a fresh comparison

Use a new directory, either on macOS with the built-in sandbox or on Linux
with Docker and the pinned guest image listed in `node "$lab" guide beta`. The
example uses a disposable SQLite outbox, so you can verify real writes without
a model or a delivery service.

```sh
node "$lab" init --effects outbox
cd outbox
node "$lab" doctor --config lab.json
node "$lab" iterate --out review.html --bundle evidence
```

`iterate` exits 1 here, which is expected: the candidate duplicates two
writes. See the failed checks with
`node "$lab" triage evidence --require journal`, then follow
`node "$lab" guide repair-tutorial` to test a repair. A targeted fix can pass
even while a full release is still blocked.

## Keep experiments private

Before authorizing a run, read `node "$lab" guide trust` and review any custom
host code, dependencies and costs. The guest sandbox doesn't isolate custom
host code, so use separate test accounts and disposable environments. Some
live starters need macOS, extra software and dependency downloads. Run
`node "$lab" guide --help` to find an integration. Keep in mind that a coding
assistant may send its inputs to a separate service.

Keep raw evidence and reports private. `share` produces aggregate counts
without uploading the bundle. See `node "$lab" guide privacy` for local
cleanup, and the
[security policy](https://github.com/mmarufov/agent-lab/blob/main/SECURITY.md)
for reporting security issues privately.

## License

Agent Lab's own code is [MIT](LICENSE). See the
[third-party notices](THIRD_PARTY_NOTICES.md) for bundled software and the
calendar study data.
