# Agent Lab CLI

Compare a proposed agent change with its baseline. See exactly which tasks improved, which regressed and which writes happened despite identical replies.

## Build from a fresh checkout

With Node.js 24 and npm, run these commands at the repository root.

```sh
npm ci --prefix packages/cli --ignore-scripts
npm run --prefix packages/cli build
lab="$PWD/packages/cli/dist/agent-lab.mjs"
node "$lab" demo --framework openclaw --out results.html --bundle study
```

Open `results.html` for a recorded OpenClaw repair, costs and separate validation. Run `node "$lab" report study/development --out trials.html` to inspect the exact write on `confirm-15`. The example uses disposable calendars and includes adapted [SMCalFlow 2.0](https://microsoft.github.io/task_oriented_dialogue_as_dataflow_synthesis/) data by Semantic Machines and collaborators, Microsoft, under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). See `study/README.md` for changes and attribution.

The standalone file includes the guide, starter files and coding agent skills. Keep the absolute path in this shell and use `node "$lab"` for the `agent-lab` commands below. The full pnpm workspace builds the same file with `pnpm build:cli`.

## Local beta

Use Node 24. With the trusted tarball installed, use `agent-lab` on PATH or `./node_modules/.bin/agent-lab`. With the portable file, substitute `node /absolute/path/to/agent-lab.mjs`. No account is required. Run `agent-lab install` in your project to add the Codex and Claude Code recipes and a project-local copy of the executable. Installation never executes your project.

```sh
agent-lab guide beta
agent-lab init --effects outbox
cd outbox
agent-lab iterate --out review.html --bundle evidence
```

Expect rejection and exit 1. Open `review.html` and inspect the two duplicate writes. Use `agent-lab gate evidence --require journal --junit checks.xml` for CI. A bundle can verify correctly while the candidate fails its checks. The SQLite starter needs a macOS sandbox or Docker on Linux. No model is involved.

Use `agent-lab triage evidence --require journal` to see the failed trials. Follow `agent-lab guide repair-tutorial` to test the repair. For your own code, `agent-lab guide fixes` covers a targeted check, a cost estimate before fresh validation and a local review patch. To update an older install, run the new executable with `install --preview`, review changes, then use `install --upgrade` to back up and replace the local CLI and skills.

After a trusted final comparison saves a new version, your coding agent should pause. Preview with `agent-lab review v2` using the version from history. Choose whether to prepare a local draft, test another edit, or switch back. See `agent-lab guide iteration` for the commands. Acceptance never overrides failed release checks.

Use `agent-lab guide --help` for short offline sections. Start with `guide cases` to import examples, `guide frameworks` for JavaScript SDKs with local Ollama or `guide openclaw` for isolated calendar servers. Only run reviewed host adapters and verifiers. Keep reports and evidence private until you have checked their contents.
