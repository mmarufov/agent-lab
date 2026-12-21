# Keep evidence private

Agent Lab keeps local history and diagnostics under `.agent-lab/`. Keep this directory private and ignored by Git. The CLI warns about sensitive exports outside that directory. Inside it, the warning is suppressed only when Git confirms the destination is ignored. A warning can also mean the CLI could not establish the Git status. Agent Lab preserves existing ignore rules and creates independent ignore files for new run and history directories. Review Git status before committing. File permissions alone cannot prevent a commit or upload.

## Share counts

Give a teammate the numbers without sending prompts, source code, answers or tool payloads. From a directory with a trusted saved comparison, run one of these commands.

```sh
agent-lab share evidence
agent-lab share evidence --out metrics.json
agent-lab share evidence --json
```

Each command verifies the bundle and recomputes its comparison offline. The summary contains only the format version, measurement category and aggregate counts. `--out` creates a new owner-only JSON file. `--json` wraps the same data in the usual CLI envelope. Nothing is uploaded.

- `expected` is the planned number of pairs. `scored` counts pairs with both attempts complete and scored. Only those pairs contribute to `fixed` and `lost`.
- The two arms report totals for recorded attempts, including any unmatched attempts. Missing token data appears as `null`. Fixture usage is synthetic.
- Review counts before sharing, especially for small or sensitive cohorts. A summary cannot prove a change is ready to release.

Full HTML reports, raw JSON output of inspection commands, drafts, cases and evidence bundles may contain private material. JUnit can contain case identifiers. Keep these files out of public logs and issue attachments. A local coding agent or model provider may send its inputs to a separate service. Check its settings before allowing access. Use `share` when the agent only needs totals.

## Remove raw logs

Run `agent-lab clean-logs RUN_ID` with one finished local run from `agent-lab history`. This previews the number, category and total size of the files. It leaves everything in place. Check whether the raw records are still needed for a separate audit. After approval, use the printed command with `--apply DIGEST` to permanently delete the listed categories for that run.

The preview covers recognized event streams, model logs and diagnostics in recorded attempts' private directories. This includes OpenClaw's numbered model requests and response streams. Cleanup uses exact filename patterns, so keep custom artifacts in separate subdirectories and avoid reusing diagnostic filenames. A changed selection, linked log, damaged run or unfinished run stops cleanup. Keep the project idle during cleanup. If interrupted, preview again to see what remains.

Cleanup preserves evidence, attempt data, calendar operations and snapshots, disk snapshots, verifier code, version history and any external copies. These can still contain sensitive material. Removing logs is irreversible and does not erase the whole experiment.
