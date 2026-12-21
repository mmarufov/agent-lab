# Releasing the Agent Lab CLI

Build a portable Node 24 file and one npm tarball from the same checkout.
The web workbench, database and model servers are separate. A release does
not require starting any of them.

**Current status** — local beta. The package name is `@mmarufov/agent-lab`
and the command is `agent-lab`. The CLI manifest remains private pending npm
scope verification. The workflow cannot approve npm publication, create a
GitHub release or change repository settings.

## Check a local candidate

Use a clean, reviewed checkout on macOS or Linux with Node 24, npm and tar.
Run in a disposable environment without project or publisher secrets. The
consumer test runs guest code and requires the macOS sandbox or Docker on
Linux with the [pinned image](../CONTRIBUTING.md#check-your-change).

```sh
set -eu
out="$(mktemp -d)/candidate"
npm ci --prefix packages/cli --ignore-scripts --no-audit --no-fund
(cd packages/cli && npm audit --audit-level=high && npm audit signatures)
node --test scripts/release/artifact.test.mjs
node scripts/release/prepare.mjs "$out"
node tests/experiments/cli-packed.mjs "$out/agent-lab.tgz"
(cd "$out" && shasum -a 256 -c SHA256SUMS)
printf 'Inspect %s\n' "$out"
```

The preparer creates a **new** directory. Review the tarball, `agent-lab.mjs`,
README, LICENSE, notices and SHA256SUMS together. The reported `betaBlockers` do not prevent
a local rehearsal. With `--beta`, any blocker makes the command fail.
Discard a failed build's output. Always test the exact archive being shipped.

The [file list](../scripts/release/cli-files.txt) is intentionally narrow.
The checker verifies the contents, package metadata, bounded size, absence
of install hooks and separate runtime dependencies, lockfile origins and
embedded notices. It screens for common private values, including all six
uncompressed study inputs. Review new examples, documentation, source,
nested lockfiles and logs manually too. The [consumer test](../tests/experiments/cli-packed.mjs)
installs the tarball offline with scripts disabled and compares the expanded
replays against the recorded evidence byte for byte. These checks do not
authenticate an unfamiliar archive. Never execute a third-party build here.

## Owner setup before staging

1. Verify ownership of the [npm scope](https://docs.npmjs.com/about-scopes/)
   with `npm whoami --registry=https://registry.npmjs.org/` for the personal account.
   Use MFA and preserve recovery codes. Set the GitHub repository variable
   `CLI_NPM_PACKAGE` to the exact approved scoped name. Keep the project root
   private. If the package name changes, update the CLI manifest, lockfile,
   tests and install examples together.
2. Verify that the [MIT license](../LICENSE) matches `packages/cli/LICENSE`
   and the standalone executable includes it. Keep [the data and dependency notices](../packages/cli/THIRD_PARTY_NOTICES.md)
   intact. Remove the **CLI's** private flag only in a reviewed release
   change after confirming ownership.
3. Enable [secret scanning, push protection and dependency alerts](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/enabling-features-for-your-repository/managing-security-and-analysis-settings-for-your-repository),
   security updates and [private reporting](https://docs.github.com/en/code-security/how-tos/report-and-fix-vulnerabilities/configure-vulnerability-reporting/configure-for-a-repository).
   Review historical alerts. Revoke exposed credentials at the issuer.
4. Protect `main` with required verification and block force pushes.
   Restrict `cli-v*` tag creation, modification and deletion to release
   maintainers. Protect the `npm-beta` environment, restrict it to beta tags
   and configure reviewer approval. Require approval of untrusted workflow
   runs. Enable [immutable releases](https://docs.github.com/en/code-security/concepts/supply-chain-security/immutable-releases).
5. For a new package, the npm owner must explicitly authorize first use of
   the name. [First staging creates a public placeholder](https://docs.npmjs.com/staged-publishing/).
   Rehearse the workflow first and keep the exact tested archive. Use npm
   11.15 or later and an authenticated owner session for initial staging
   only, with `npm stage publish ./agent-lab.tgz --tag beta --access public --ignore-scripts`.
   Stop here if ownership or public visibility is unresolved.
6. Once npm package settings exist, configure [trusted publishing](https://docs.npmjs.com/trusted-publishers/)
   for `mmarufov/agent-lab`, workflow `cli-beta.yml`, environment `npm-beta`.
   Allow only **staging**. Disable direct publication and tag management for
   CI. Do not store a long-lived npm token in GitHub.

## Stage an approved revision

Run **CLI beta candidate** from Actions with the staging checkbox clear to
rehearse. The workflow builds one archive and tests those bytes on Linux and
macOS. Additional jobs test a basic install and replay on the Node 24 minimum
and Windows. Those checks do not establish Windows guest support. Only run
this workflow on public, reviewed inputs. Its artifacts are retained for
five days and can be downloaded by people with repository access.

For subsequent staged releases, use a protected tag `cli-vVERSION` on a
commit that passed the main push verification. VERSION must match the CLI
manifest, including the beta suffix. Run the workflow on the tag and request
staging explicitly. Use the following command with an already approved tag.

```sh
gh workflow run cli-beta.yml --ref "$TAG" -f stage_beta=true
```

The staging job receives a short-lived OIDC identity only after the consumer
tests pass and the environment allows the job. It has no checkout or build
step and checks the tarball digest before staging. The npm maintainer must
still review and approve publication separately.

## Verify before approval

Download the candidate archive and notices from the exact successful run.
Compare its SHA-256 with the build receipt and review its contents and
provenance. Use a separate authenticated npm session for [stage review](https://docs.npmjs.com/cli/v11/commands/npm-stage/).
Set `ARTIFACT` to the absolute candidate directory and `STAGE_ID` to the
identifier from the staging step.

```sh
set -eu
: "${ARTIFACT:?}" "${STAGE_ID:?}"
(cd "$ARTIFACT" && shasum -a 256 -c SHA256SUMS)
npm stage view "$STAGE_ID"
review="$(mktemp -d)"
(cd "$review" && npm stage download "$STAGE_ID")
set -- "$review"/*.tgz
test "$#" = 1 && test -f "$1" || exit 1
cmp "$ARTIFACT/agent-lab.tgz" "$1"
```

Stop on any mismatch. Check name, version, tag, public access and publisher
in npm. Approving with 2FA makes the package public. Never automate this
step. Verify the actual public registry install in a fresh project before
announcing it. Keep prereleases on `beta`.

Prepare a draft GitHub prerelease with the tested files, checksums, license,
notices and upgrade instructions before making it immutable. A consumer with
GitHub CLI can verify the exact asset from a new directory before execution.

```sh
set -eu
: "${TAG:?}"
gh release download "$TAG" -R mmarufov/agent-lab --pattern agent-lab.mjs
gh release verify-asset "$TAG" agent-lab.mjs -R mmarufov/agent-lab
node agent-lab.mjs --version
```

If a release is faulty, halt further staging, reject pending versions,
restore the previous good channel tag where available and
[deprecate](https://docs.npmjs.com/cli/v11/commands/npm-deprecate/) the bad
version. Issue an advisory if appropriate and publish the correction with
a new version. Project-local copies need a deliberate upgrade. Preview the
new file with `install --preview` before `install --upgrade`.
