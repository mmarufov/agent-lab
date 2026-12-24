# Releasing the Agent Lab CLI

Build a portable Node 24 file and one npm tarball from the same checkout.
The web workbench, database and model servers are separate, and a release
doesn't need any of them running.

The CLI is a local beta. The package name is `@mmarufov/agent-lab` and the
command is `agent-lab`. The CLI manifest stays private until the npm scope
is verified. The workflow can't approve npm publication, create a GitHub
release or change repository settings.

## Check a local candidate

Use a clean, reviewed checkout on macOS or Linux with Node 24, npm and tar,
in a disposable environment with no project or publisher secrets. The
consumer test runs guest code, so it needs the macOS sandbox, or Docker on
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

The preparer creates a new directory and fails if the path already exists.
Review the tarball, `agent-lab.mjs`, README, LICENSE, notices and SHA256SUMS
together. The reported `betaBlockers` don't stop a local rehearsal, but with
`--beta` any blocker makes the command fail. Discard a failed build's
output, and always test the exact archive you're shipping.

The [file list](../scripts/release/cli-files.txt) is deliberately narrow.
The checker verifies the contents, package metadata, bounded size, absence
of install hooks and separate runtime dependencies, lockfile origins and
embedded notices. It also screens for common private values, including all
six uncompressed study inputs, but review new examples, documentation,
source, nested lockfiles and logs by hand too. The
[consumer test](../tests/experiments/cli-packed.mjs) installs the tarball
offline with scripts disabled and compares the expanded replays with the
recorded evidence byte for byte. None of these checks authenticate an
unfamiliar archive, so never run a third-party build here.

## Owner setup before staging

1. Verify that the personal account owns the
   [npm scope](https://docs.npmjs.com/about-scopes/) with
   `npm whoami --registry=https://registry.npmjs.org/`. Use MFA and keep the
   recovery codes. Set the GitHub repository variable `CLI_NPM_PACKAGE` to
   the exact approved scoped name, and keep the project root private. If the
   package name changes, update the CLI manifest, lockfile, tests and
   install examples together.
2. Verify that the [MIT license](../LICENSE) matches `packages/cli/LICENSE`
   and that the standalone executable includes it. Keep
   [the data and dependency notices](../packages/cli/THIRD_PARTY_NOTICES.md)
   intact. Remove the private flag from the CLI manifest (not the project
   root) only in a reviewed release change, after confirming ownership.
3. Enable [secret scanning, push protection and dependency alerts](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/enabling-features-for-your-repository/managing-security-and-analysis-settings-for-your-repository),
   security updates and [private reporting](https://docs.github.com/en/code-security/how-tos/report-and-fix-vulnerabilities/configure-vulnerability-reporting/configure-for-a-repository).
   Review historical alerts, and revoke any exposed credentials at the
   issuer.
4. Protect `main` with required verification and block force pushes.
   Restrict creating, modifying and deleting `cli-v*` tags to release
   maintainers. Protect the `npm-beta` environment, restrict it to beta tags
   and configure reviewer approval. Require approval for untrusted workflow
   runs, and enable [immutable releases](https://docs.github.com/en/code-security/concepts/supply-chain-security/immutable-releases).
5. For a new package, the npm owner must explicitly authorize the first use
   of the name.
   [The first staging creates a public placeholder](https://docs.npmjs.com/staged-publishing/).
   Rehearse the workflow first and keep the exact archive you tested. For
   the initial staging only, use npm 11.15 or later, an authenticated owner
   session and
   `npm stage publish ./agent-lab.tgz --tag beta --access public --ignore-scripts`.
   Stop here if ownership or public visibility is unresolved.
6. Once the npm package settings exist, configure
   [trusted publishing](https://docs.npmjs.com/trusted-publishers/) for
   `mmarufov/agent-lab`, workflow `cli-beta.yml` and environment `npm-beta`.
   Allow staging only, and disable direct publication and tag management
   for CI. Don't store a long-lived npm token in GitHub.

## Stage an approved revision

To rehearse, run **CLI beta candidate** from Actions with the staging
checkbox unchecked. The workflow builds one archive and tests those exact bytes
on Linux and macOS. Extra jobs test a basic install and replay on the
Node 24 minimum and on Windows, but they don't establish Windows guest
support. Only run this workflow on public, reviewed inputs: its artifacts
are kept for five days, and anyone with repository access can download
them.

For later staged releases, use a protected `cli-vVERSION` tag on a commit
that passed the main push verification. VERSION must match the CLI
manifest, including the beta suffix. Run the workflow on the tag and
request staging explicitly. With an already approved tag, the command is:

```sh
gh workflow run cli-beta.yml --ref "$TAG" -f stage_beta=true
```

The staging job gets a short-lived OIDC identity only after the consumer
tests pass and the environment allows the job. It has no checkout or build
step, and it checks the tarball digest before staging. The npm maintainer
still has to review and approve publication separately.

## Verify before approval

Download the candidate archive and notices from the exact successful run.
Compare the archive's SHA-256 with the build receipt, and review its
contents and provenance. Use a separate authenticated npm session for
[stage review](https://docs.npmjs.com/cli/v11/commands/npm-stage/). Set
`ARTIFACT` to the absolute candidate directory and `STAGE_ID` to the
identifier from the staging step, then run:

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

Stop on any mismatch. In npm, check the name, version, tag, public access
and publisher. Approving with 2FA makes the package public, so never
automate this step. Before announcing the release, verify the actual
install from the public registry in a fresh project. Keep prereleases on
`beta`.

Prepare a draft GitHub prerelease with the tested files, checksums,
license, notices and upgrade instructions before making it immutable. A
consumer with the GitHub CLI can then verify the exact asset from a new
directory before running it:

```sh
set -eu
: "${TAG:?}"
gh release download "$TAG" -R mmarufov/agent-lab --pattern agent-lab.mjs
gh release verify-asset "$TAG" agent-lab.mjs -R mmarufov/agent-lab
node agent-lab.mjs --version
```

If a release is faulty, halt further staging, reject pending versions,
restore the previous good channel tag where one exists and
[deprecate](https://docs.npmjs.com/cli/v11/commands/npm-deprecate/) the bad
version. Issue an advisory if appropriate, and publish the correction as a
new version. Project-local copies need a deliberate upgrade: preview the
new file with `install --preview` before `install --upgrade`.
