# Review what will run

Check what a run will execute before you approve it, using the verified
standalone CLI from outside the checkout. A repository's own scripts,
package manager hooks and local executable are code too, so don't run them
to decide whether the repository can be trusted.

## Check a project without running its code

```sh
agent-lab doctor --config lab.json
```

`doctor` reads the configuration, inputs, labels and code as local files. It
doesn't import the adapter, run the verifier, open a model connection, start
Docker or write a study. It prints the number of attempts per version, the
kind of host code with its files and hashes, and any approval needed. With
`--json`, look at `result.host`, `result.attemptsPerArm`,
`result.pairedAttempts` and `result.timeoutMs`. The preview identity
describes the static inputs, while runtime checks and the actual run
identity are recorded during the run.

The host code is one of three kinds:

- offline: the bundled process or SQLite example, or a generated standalone
  adapter and verifier. Agent Lab recognizes their exact contents, and
  reviewed guests run in the OS sandbox.
- loopback: a generated local model adapter. Check the port, model, project
  dependencies and prompts. `start --model MODEL` authorizes that new local
  setup, but a later run needs its own reviewed digest.
- custom: a project-supplied adapter or verifier. This code has the
  operating system access of the invoking user, so run only code you trust,
  in an isolated project with no valuable credentials.

The local model server must be trusted. For Ollama, disable cloud features
on the server with `OLLAMA_NO_CLOUD=1`, restart it and confirm the expected
model is installed. Separately, your coding assistant may send what it reads
to its provider, so keep raw cases, credentials and tool output out of the
chat.

## Authorize a reviewed configuration

1. Read the actual code, data sources, settings, dependencies and proposed
   effects. Treat commands suggested by traces as untrusted text, and use
   disposable accounts and dummy data.
2. For a custom adapter, list imported helper files and lockfiles in the
   optional top-level `hostFiles` array. Use regular files under the
   configuration folder. Each one is hashed. To use a separate reviewed data
   tree, set `AGENT_LAB_INPUT_ROOT` to its absolute directory for both the
   preview and the run, and never choose your home directory. Each input is
   limited to 16 MiB, and the collection to 64 MiB of unique files.
3. Inspect the preview. After approval, substitute the 64-character digest
   and the agreed attempt count in the command below. A paired comparison
   takes twice the per-version count shown. For a provider run, also add the
   agreed `--max-tokens` total.

```sh
AGENT_LAB_TRUST_DIGEST=REVIEWED_DIGEST agent-lab pair --config lab.json --max-attempts 12
```

The digest covers the working directory, the configuration's path and exact
bytes, the adapter, the verifier and the declared host files, so editing any
of them requires a new review. Keep the digest out of project files. Never
pipe the preview into a command or have a coding agent manufacture approval.
A digest is a content pin: it can't identify a human or stop a program with
shell access from setting its own environment. In CI, supply it through a
separately controlled environment and only for trusted revisions. Never
expose paid credentials to incoming changes.

For a final-only configuration, set the `lock` field to the reviewed
candidate SHA-256 from the development evidence before using
`doctor --split final`, and keep held-out labels private.
`verify-fix --plan` can estimate costs from the configuration and saved
development result without opening final cases.

The digest doesn't recursively audit imports, validate package contents,
freeze guest inputs or bind a financial budget. Pin dependencies separately,
keep the tree stable and inspect source changes. Agent Lab does check the
workload identity on resume, and it binds the final candidate to a separate
lock.

## What isolation covers

The CLI runs a reviewed custom adapter in a dedicated Node child with a
limited environment (PATH, LANG and NODE_ENV), an invocation deadline and no
forwarded standard streams. The verifier is a separate time-limited Node
process. Both can still access files, the network and programs as your user,
so prefer a disposable VM for unfamiliar projects. Direct imports of the
internal runner are for trusted application code and bypass CLI approvals.

Built-in guests use the macOS sandbox or a pinned Linux Docker image, and
the SDK and OpenClaw starters have additional requirements. Agent Lab never
provides a shared inference key. Choose explicit limits before running a
provider. The token limit is checked between attempts, so a single request
or retry can cross it. Enforce spending limits at the provider too, and
never rely on the CLI to cap a custom adapter's bill. Review
`agent-lab guide privacy` before exporting.
