# Security policy

Agent Lab is in local beta. Security fixes target the latest source on the
default branch. Use a current, patched Node.js 24 and a reviewed checkout, and
check the [release guide](docs/cli-release.md) before you trust an archive: an
npm name in a manifest doesn't establish publisher ownership.

## Report privately

Use [GitHub private reporting](https://github.com/mmarufov/agent-lab/security/advisories/new)
when available. If the form is unavailable, use the contact listed on the
[maintainer's profile](https://github.com/mmarufov) to request a private
channel. Keep sensitive details out of public issues and public logs.

Include the affected version or commit, your OS, Node version and installation
method, a minimal example with invented data, the expected behavior and the
observed impact. Don't send tokens, provider keys, raw traces, real customer
data, personal calendar records or the contents of `.agent-lab/`. If a
credential was exposed, revoke it at the issuer first.

## Run experiments safely

- Preview project changes with `agent-lab install --preview`, and inspect
  skills and project files before you let a coding agent act on them. Trace
  text and model output can contain misleading instructions.
- Start with `agent-lab doctor --config lab.json` and review the host files,
  dependencies, settings, permitted effects and destinations. Guest
  restrictions don't extend to arbitrary host code, so only authorize host
  code you trust, and run unfamiliar software in a disposable, isolated
  environment with no personal files or credentials.
- The [OpenClaw starter](docs/experiments/openclaw.md) installs a separate
  runtime only with explicit approval, but its version check runs OpenClaw
  setup code on the host even in check mode, so review the runtime and
  launcher first. `agent-lab demo --framework openclaw` gives you an offline
  replay without it.
- Prefer disposable services and test accounts, and never connect production
  calendars or grant deployment credentials for an evaluation. Token pauses
  can't cap charges for an in-flight call, external tools or a coding
  assistant.
- Keep full reports, bundles and logs private. `agent-lab share BUNDLE`
  recomputes aggregate results locally, but review even the aggregate counts
  before you share them. See the [privacy guide](docs/experiments/privacy.md).
- Verify the origin of release assets before you run them. A checksum bundled
  with an archive helps detect corruption, but a malicious distributor could
  replace both the archive and that checksum.
