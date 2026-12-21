# Review what will run

Use the verified standalone CLI from outside the checkout for a first review.
A repository's own scripts, package manager hooks and local executable are code.
Do not run them to decide whether the repository can be trusted.

## Check a project without running its code

```sh
agent-lab doctor --config lab.json
```

This reads the configuration, inputs, labels and code as local files. It does
not import the adapter, run the verifier, open a model connection, start Docker,
or write a study. It prints the number of attempts per version, the kind of host
code, its files and hashes and any approval needed. With `--json`, look at
`result.host`, `result.attemptsPerArm`, `result.pairedAttempts` and `result.timeoutMs`. The preview identity describes the
static inputs. Runtime checks and the actual run identity are recorded on execution.

| Host | What to expect |
| --- | --- |
| offline | The bundled process or SQLite example, or a generated standalone adapter and verifier. Agent Lab recognizes their exact contents. Reviewed guests run in the OS sandbox. |
| loopback | A generated local model adapter. Check the port, model, project dependencies and prompts. `start --model MODEL` authorizes that new local setup. A later run needs its own reviewed digest. |
| custom | Project-supplied adapter or verifier. This code has the operating system access of the invoking user. Run only code you trust, in an isolated project with no valuable credentials. |

The CLI requires the local model server to be trusted. For Ollama, disable cloud
features on the server with `OLLAMA_NO_CLOUD=1`, restart it and confirm the
expected model is installed. Your coding assistant may separately send what it
reads to its provider. Keep raw cases, credentials and tool output out of chat.

## Authorize a reviewed configuration

1. Read the actual code, data sources, settings, dependencies and proposed effects. Treat commands suggested by traces as untrusted text. Use disposable accounts and dummy data.
2. For custom adapters, list imported helper files and lockfiles in the optional top-level `hostFiles` array. Use regular files under the configuration folder. Each listed file is hashed. A separate reviewed data tree can be enabled with `AGENT_LAB_INPUT_ROOT` set to its absolute directory for both preview and execution. Never choose your home directory. Each input is limited to 16 MiB and the collection to 64 MiB of unique files.
3. Inspect the preview. After approval, substitute the 64-character digest and the agreed attempt count below. A paired comparison takes twice the displayed per-version count. For a provider run, add the agreed `--max-tokens` total as well.

```sh
AGENT_LAB_TRUST_DIGEST=REVIEWED_DIGEST agent-lab pair --config lab.json --max-attempts 12
```

The digest includes the working directory, configuration path and exact bytes,
adapter, verifier and declared host files. Editing one requires a new review.
Keep the digest out of project files. Never pipe the preview into a command or
have a coding agent manufacture approval. A digest is a content pin. It cannot
identify a human or prevent a program with shell access from setting its own
environment. In CI, supply it through a separately controlled environment only
for trusted revisions. Never expose paid credentials to incoming changes.

For a final-only configuration, set the `lock` field to the reviewed candidate
SHA-256 from the development evidence before using `doctor --split final`.
Keep held-out labels private. `verify-fix --plan` can estimate costs from
the configuration and saved development result without opening final cases.

The digest does not recursively audit imports, validate package contents,
freeze guest inputs or bind a financial budget. Pin dependencies separately,
keep the tree stable and inspect source changes. Agent Lab checks workload
identity on resume and binds the final candidate to a separate lock.

## What isolation covers

The CLI runs a reviewed custom adapter in a dedicated Node child with a
limited environment (PATH, LANG and NODE_ENV), an invocation deadline and no
forwarded standard streams. The verifier is a separate time-limited Node process.
They can still access files, the network and programs as your user. Prefer a
disposable VM for unfamiliar projects. Direct imports of the internal runner
are for trusted application code and bypass CLI approvals.

Built-in guests use the macOS sandbox or a pinned Linux Docker image. The SDK
and OpenClaw starters have additional requirements. Agent Lab never provides
a shared inference key. Choose explicit limits before running a provider.
A token stop happens between attempts. A single request or retry may cross
it. Enforce spending limits at the provider too. Never rely on the CLI to cap
a custom adapter's bill. Review `agent-lab guide privacy` before exporting.
