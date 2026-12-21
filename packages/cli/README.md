# Agent Lab CLI

Test a change to an AI agent on the same tasks as the original. See which
cases improved, which regressed and which writes changed behind identical
replies. Runs and evidence stay in your project.

## Run the standalone demo

With Node.js 24, verify the download against a trusted release. From the
extracted directory run the following commands. No package installation
or model is required.

```sh
node agent-lab.mjs --version
node agent-lab.mjs demo --framework vercel-ai --out demo.html
```

Open `demo.html` in a browser. Click **Reliability** and expand `pr-526`
to see two incorrect citations despite correct block decisions. To reuse the
same file in another directory, set `lab="$PWD/agent-lab.mjs"` in this shell.

## Install from a local tarball

For a verified tarball, use a fresh directory and run

```sh
npm install --offline --ignore-scripts --no-audit --no-fund ./agent-lab.tgz
lab="$PWD/node_modules/@mmarufov/agent-lab/dist/agent-lab.mjs"
```

Run `node "$lab" --version`. A local npm install also provides `./node_modules/.bin/agent-lab`. Use the absolute `lab` path if you change directory.

## Try the CLI from source

From a fresh checkout with Node 24 and npm, run `npm run demo`. It installs
the pinned CLI build tools, builds the executable and writes an offline
report. No account, model or database setup is required. Inspect the
[Vercel AI SDK experiment](https://github.com/mmarufov/agent-lab/tree/main/examples/vercel-ai)
to see which tool responses saved tokens and why two citations still failed.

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

Open `results.html` to review the fix and separate validation. Use
`node "$lab" report study/development --out trials.html` to inspect the
write to an unchanged calendar time on `confirm-15`. The example uses
fictional calendars and adapted [SMCalFlow 2.0](https://microsoft.github.io/task_oriented_dialogue_as_dataflow_synthesis/)
data under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).
See `study/README.md` for the method, limitations and attribution.

## Connect a coding agent

Keep the absolute path above or use a verified standalone executable. In a
trusted target project, preview first. Installation adds a project-local
copy and matching Codex and Claude Code skills without executing your agent.

```sh
node "$lab" install --preview
node "$lab" install
node .agent-lab/bin/agent-lab.mjs guide beta
```

Reload your coding agent's skills. Ask it to compare a specific change,
show lost cases and wait for your decision. For upgrades, run the **new**
executable from outside the project copy with `install --preview`, then
`install --upgrade` to back up and replace changed files. To remove a
project copy, use that same verified installer with `uninstall` to preview
the operation. Review the plan before applying the displayed digest.
Experiment history remains in the project.

## Run a fresh comparison

Use a new directory on macOS with the built-in sandbox or on Linux with
Docker and the pinned guest image from `node "$lab" guide beta`. A disposable
SQLite outbox lets you verify real writes with no model or delivery service.

```sh
node "$lab" init --effects outbox
cd outbox
node "$lab" doctor --config lab.json
node "$lab" iterate --out review.html --bundle evidence
```

Expect exit 1. The candidate duplicates two writes. Inspect the failed
checks with `node "$lab" triage evidence --require journal` and follow
`node "$lab" guide repair-tutorial` to test a repair. A targeted fix can
pass even when a full release is still blocked.

## Keep experiments private

Read `node "$lab" guide trust` and review custom host code, dependencies
and costs before authorizing a run.
The guest sandbox does not isolate custom host code. Use separate test
accounts and disposable environments. Some live starters require macOS,
other software and dependency downloads. Use `node "$lab" guide --help`
to find an integration. A coding assistant may send its inputs to a
separate service.

Keep raw evidence and reports private. `share` produces aggregate counts
without uploading the bundle. See `node "$lab" guide privacy` for local
cleanup and the [security policy](https://github.com/mmarufov/agent-lab/blob/main/SECURITY.md)
for confidential reporting. The CLI remains a local beta.

## License

Agent Lab's original code is licensed under [MIT](LICENSE). See the
[third-party notices](THIRD_PARTY_NOTICES.md) for bundled software and
the calendar study data.
