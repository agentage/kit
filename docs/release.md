# Release the kit

How the six public packages and the app host program image are released. The short form is in
the [README](../README.md#how-a-change-is-released).

A `v<version>` tag on master, or a manual dispatch, runs `.github/workflows/release.yml`. The tag
must be the version of one package. The workflow runs `verify`, then publishes every package
version not yet on npm, using OIDC trusted publishing with provenance. It skips private packages.

The same run builds the app host program image from `packages/apphost/Dockerfile`. It pushes
`ghcr.io/agentage/platform/apphost:<version>` and a tag of the commit. Then it uploads the record
`agentage-apphost.json` to the release `@agentage/apphost@<version>`. This job needs only
`verify`, so a held npm publish does not stop it. It does nothing when the record is already on
the release. A re-run records the image that it pushed before. It refuses a version tag with
another digest. The decision and the record are in `packages/apphost/scripts/image-release.mjs`.

The data service image comes from the same job, in the same way: `packages/data/Dockerfile`,
`ghcr.io/agentage/platform/data`, the record `agentage-data.json` on the release
`@agentage/data@<version>`. The package `@agentage/data` is private: it is never on npm.

Before that, CI builds [the probe extension](https://github.com/agentage/examples) on the
packed packages, runs `up`, and checks every part image and the served discovery document. A kit
change is proven in containers before it ships.

## Reusable workflows for extension repos

A repo of extensions calls `.github/workflows/_extension-ci.yml` and `_extension-release.yml` of
this repo instead of keeping its own copy. The caller keeps `on:`, `concurrency:`, `permissions:`
and a `ci-required` job that needs the called CI. Pin the call to a commit of this repo with a `# v`
comment. The release runs `release --changed` once per folder, with the `@agentage/cli` in the
lockfile of that folder, so no hand pin is needed. It runs `verify` only in the folders that
`release --changed --dry-run` lists. When the plan of a folder fails, it verifies that folder. The
release input `runner` (default `ubuntu-latest`) sets the runner label; it must have Docker. A
private package skips npm, so only a public one needs a hosted runner.

The CI takes two optional inputs, `runner` and `docker-runner`. `runner` is for the jobs with no
Docker, and for the `verify` of an extension with no store. `docker-runner` is for the `local` jobs
and for the `verify` of an extension with a store. Each is one runner label, `ubuntu-latest` by
default. A runner needs `git` and `jq`; `docker-runner` also needs Docker with compose, `gh` and the
Chromium OS libraries, and must be a fresh host for each job: the jobs start fixed container names
and ports (ClickHouse on 8123) and leave them behind. Do not run pull requests from forks on a
self-hosted runner: the jobs run code of the pull request.

## Release order, kit to template

A kit change reaches new extensions in this order. Do the steps one at a time. When a merge or a
run fails, stop and find the cause: never start a later step on a failed one.

1. Kit release PR (`chore(release): extension X.Y.Z`): set `version` in
   `packages/<name>/package.json` and add a line on the change to `packages/<name>/README.md`.
   `scripts/check-bumps.mjs` refuses a version that moves with no other change in its package.
2. Set the same version in `package-lock.json` by script, not with `npm version -w` or
   `npm install`: both remove the `libc` fields from the lock. A `JSON.parse` and
   `JSON.stringify(lock, null, 2)` round trip keeps the file as npm writes it:
   `node -e "const fs=require('fs'),l=JSON.parse(fs.readFileSync('package-lock.json'));l.packages['packages/<name>'].version='X.Y.Z';fs.writeFileSync('package-lock.json',JSON.stringify(l,null,2)+'\n')"`
3. Merge the PR when CI is green. Push the tag on the merge commit (only the owner, or an agent
   that the owner asks): `git tag vX.Y.Z <merge commit> && git push origin vX.Y.Z`.
4. Wait for npm: `npm view @agentage/<name>@X.Y.Z version` prints the version after about 3
   minutes.
5. Cli pin PR in `agentage/cli`: set the exact kit version in `package.json`, `package-lock.json`
   and `src/core/kit-bundle.test.ts`. Merge it when CI is green.
6. Only after the pin PR is merged: `gh workflow run prepare-release.yml -R agentage/cli -f bump=auto`.
   It opens the `chore(release)` PR with auto-merge; its merge publishes the cli. Wait for
   `npm view @agentage/cli version`.
7. Template pin PR in this repo: set `@agentage/cli` in `template/package.json` and
   `template/package-lock.json` (and `@agentage/extension` and `engines.agentage` for a kit minor).
   The template lock is the one place of the cli version: kit CI (`Template create`) and the
   template `release.yml` take the cli from it. `create` copies `template/` from master at once.

## Places that name a version

A version bump also changes every place that names it. Before the push, grep both repos for the old
version strings.

- `package.json` and `package-lock.json` (by script, see step 2), and a section for the new version
  at the top of the package `CHANGELOG.md`.
- The `@agentage/extension` peer and dev ranges of `packages/apphost/package.json`, and its exact pins
  of `@agentage/shell-dashboard` and `@agentage/shell-docs`.
- The five fixtures `packages/apphost/fixtures/check/*/installation.json` (`program.version`): the
  apphost version.
- `WIDGET_VERSION` in `packages/widget/src/host/version.ts`: the widget version.
- The kit range `^<major.minor>` in `packages/extension/fixtures/*/package.json`,
  `src/test-support/packages.ts` and the tests that name it (a kit minor only).
- In `agentage/cli`: `package.json`, `package-lock.json`, `src/core/kit-bundle.test.ts`,
  `e2e/daemon-shell.test.ts` (apphost and shell versions), and the fixtures of the extensions.
- In `template/`: `package.json` and `package-lock.json`.

## Non-extension packages

A tag names one package version, so it starts the release of the extension only. A release with no
extension change (for example a shell or the apphost alone) is started by a dispatch of
`release.yml` on master: `gh workflow run release.yml -R agentage/kit --ref master`. It publishes
every version that is not on npm yet. Npm publishes only from `release.yml`.

## When a release run fails

Run the failed run of the tag again (`gh run rerun <id> -R agentage/kit`). Do not open a
version-only PR: CI refuses a package version that moves with no other change in that package
(`scripts/check-bumps.mjs`). A second attempt is safe:

- it passes the "release already exists" guard, which stops only a first attempt;
- the publish step skips each version that is already on npm, so it publishes only what is missing;
- a package whose `@agentage` dependency is not on npm yet waits, and the next attempt publishes it.

A version that the run staged (`STAGED for approval` in the log) needs the owner: approve or discard
it on npmjs.com, then run the attempt again. A run that failed in `Verify` on a known flaky test is
the same case. A real defect is a fix PR with a new version; that PR changes the package, so the
check passes.

## First publish of a new package name

A name that is not on npm yet has no trusted publisher, and `release.yml` has no token: its publish
and its stage both fail. When npm answers 404 for the name, the run holds it with "new package
name: first publish needs the owner". The owner gives the name a trusted publisher; the pipeline
then publishes the real version (done this way for `@agentage/apphost` and
`@agentage/shell-dashboard`, 2026-11-19; `@agentage/shell-docs` needs the same one-time bootstrap before its first release, and the release run publishes it before `@agentage/apphost`, which depends on it by an exact version):

1. Publish a placeholder by hand: a two-file package (`package.json` and `README.md`) at version
   `0.0.0-bootstrap.0`, `npm publish --access public --tag bootstrap`. On a first publish npm also
   points `latest` at it, until the real version is published. The trusted publisher was added on
   the name with this placeholder; a name with no version was not tried. A hand publish of
   `0.0.0-stage` is refused with 403 ("You cannot publish using the version"), but npm lists a
   `0.0.0-stage` version on the name anyway (as on four older `@agentage` packages): use
   `0.0.0-bootstrap.0`.
2. Add the trusted publisher with publish allowed:
   `npx npm@12 trust github <name> --repo agentage/kit --file release.yml --allow-publish --yes`.
   Without `--allow-publish` it is stage-only, and each release needs the owner again. A new
   trusted publisher expires if it does not publish within 2 days; then remove it and add it again.
3. Run the tag run again. It skips every version already on npm and publishes the new name.
4. Wait for the registry: a new version took about 3 minutes to show in `npm view`. Until the real
   version shows, `latest` may still name the placeholder; check `npm view <name> dist-tags`.

Cleanup (optional, any time, the owner): deprecate the placeholder versions and remove the
`bootstrap` dist-tag of each new name:

```
npm deprecate <name>@0.0.0-bootstrap.0 "placeholder for the first trusted publish"
npm deprecate <name>@0.0.0-stage "placeholder for the first trusted publish"
npm dist-tag rm <name> bootstrap
```
