# Security policy

Agent Lab is in local beta. Use a current patched Node.js 24 and a reviewed
checkout. Security fixes target the latest source on the default branch.
Check the [release guide](docs/cli-release.md) before trusting an archive.
An npm name in a manifest does not establish publisher ownership.

## Report privately

Use [GitHub private reporting](https://github.com/mmarufov/agent-lab/security/advisories/new)
when available. If the form is unavailable, use the contact listed on the
[maintainer's profile](https://github.com/mmarufov) to request a private
channel. Keep sensitive details out of public issues and public logs.

Include the affected version or commit, OS, Node version, installation method,
a minimal example with invented data, expected behavior and observed impact.
Do not send tokens, provider keys, raw traces, real customer data, personal
calendar records or the contents of `.agent-lab/`. If a credential was exposed,
revoke it at the issuer first.

## Run experiments safely

- Preview project changes with `agent-lab install --preview`. Inspect skills
  and project files before letting a coding agent act on them. Trace text
  and model output can contain misleading instructions.
- Start with `agent-lab doctor --config lab.json`. Review host files,
  dependencies, settings, permitted effects and destinations. Only authorize
  host code you trust. Run unfamiliar software in a disposable, isolated
  environment with no personal files or credentials. Guest restrictions
  do not extend to arbitrary host code.
- The [OpenClaw starter](docs/experiments/openclaw.md) installs a separate
  runtime only with explicit approval. Its version check runs OpenClaw setup
  code on the host even in check mode. Review the runtime and launcher first.
  Use `agent-lab demo --framework openclaw` for an offline replay without it.
- Prefer disposable services and test accounts. Never connect production
  calendars or grant deployment credentials for an evaluation. Token pauses
  cannot cap charges for an in-flight call, external tools or a coding assistant.
- Keep full reports, bundles and logs private. `agent-lab share BUNDLE`
  recomputes aggregate results locally. Review even aggregate counts before
  sharing them. See the [privacy guide](docs/experiments/privacy.md).
- Verify the origin of release assets before execution. A checksum bundled
  with an archive helps detect corruption. A malicious distributor could
  replace both the archive and that checksum.
