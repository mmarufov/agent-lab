# Keep evidence private

Agent Lab keeps local history and diagnostics under `.agent-lab/`. Keep that directory private and ignored by Git. The CLI warns about sensitive exports, except inside `.agent-lab/` when Git confirms the destination is ignored, so a warning can also mean it couldn't determine the Git status. New run and history directories get their own ignore files, and existing ignore rules are kept. File permissions can't prevent a commit or upload, so review Git status before committing.

## Share counts

To give a teammate the numbers without prompts, source code, answers or tool payloads, run one of these from a directory with a trusted saved comparison:

```sh
agent-lab share evidence
agent-lab share evidence --out metrics.json
agent-lab share evidence --json
```

Each command verifies the bundle and recomputes its comparison offline. Nothing is uploaded, and the summary holds only the format version, measurement category and aggregate counts. `--out` writes a new owner-only JSON file, and `--json` wraps the same data in the usual CLI envelope.

- `expected` is the planned number of pairs, and `scored` counts pairs with both attempts complete and scored. Only scored pairs count toward `fixed` and `lost`.
- Each version's totals include every recorded attempt, matched or not. Missing token data is `null`, and fixture usage is synthetic.
- Review the counts before sharing, especially for small or sensitive sets. A summary can't prove a change is ready to release.

Full HTML reports, raw JSON from inspection commands, drafts, cases and evidence bundles can contain private material, and JUnit can contain case identifiers, so keep them out of public logs and issue attachments. A local coding agent or model provider may send its inputs to another service. Check its settings before giving it access, and use `share` when it only needs totals.

## Remove raw logs

Run `agent-lab clean-logs RUN_ID` on one finished local run from `agent-lab history` to preview the number, category and total size of the files. Nothing is deleted yet. Check whether the raw records are still needed for a separate audit, then, after approval, run the printed command with `--apply DIGEST` to permanently delete the listed categories for that run.

The preview covers recognized event streams, model logs and diagnostics in recorded attempts' private directories, including OpenClaw's numbered model requests and response streams. Cleanup uses exact filename patterns, so keep custom artifacts in separate subdirectories and don't reuse diagnostic filenames. It stops on a changed selection, a linked log, or a damaged or unfinished run. Keep the project idle meanwhile, and if cleanup is interrupted, preview again to see what remains.

Cleanup keeps evidence, attempt data, calendar operations and snapshots, disk snapshots, verifier code, version history and any external copies, which can all still contain sensitive material. Deleting logs is irreversible and doesn't erase the whole experiment.
