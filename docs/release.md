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
and a `ci-required` job that needs the called CI. Pin the call to a commit of this repo
(next section). The release runs `release --changed` once per folder, with the `@agentage/cli` in the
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

## The pins of the reusable workflows

`pin-workflows.yml` runs when a merge to master changes one of the two files. In each repo with an
old pin it opens or updates one PR (`chain/workflow-pin`) that changes only the old `uses:` lines.

- **Pin:** the last commit on master that changed that file. The bot never moves a pin back.
- **Comment:** `# master after v<newest tag before the commit> (kit #<PR>)`. Do not write an exact
  `# vX.Y.Z`: Dependabot then moves the pin by itself, with no gate.
- **Order:** `examples` first. The gate waits for its merge (30 minutes at most), then for a green
  `Release` run on the merge commit (20 minutes at most). No PR CI runs `_extension-release.yml`.
  Then `host-core`, `host-platform`, `host-admin`, `web` and `project-factory` get their PR.
- **Red gate:** find the cause, then run the failed jobs again. Do not dispatch a new run:
  `examples` has the new pin already, so the gate passes and does not check its release.
- **Contract:** the PR has no auto-merge when an input or a secret was removed or renamed, or a new
  one is required. A changed type, default, `required` or top-level `permissions` also stops it.
  The PR body gives the reason, and a person checks the caller and merges.
- **Auto-merge:** as in the chain; in a repo that does not allow it the PR waits for a person.
- **Stop:** it runs only while `RELEASE_AUTOMATION` is `on`. A deleted variable also stops it.

By hand: `gh workflow run pin-workflows.yml -R agentage/kit -f dry_run=true` only prints.
`-f only=<repo>` takes one repo; one other than `examples` gets its PR with no gate.

## The release PR by workflow

`prepare-release.yml` writes the release PR (steps 1 and 2 of the next section) and arms auto-merge.
When the PR merges, `auto-tag-on-merge.yml` starts `release.yml` (step 3).
`prepare-release.yml` runs every day at 18:37 UTC (GitHub can start it hours later). To stop the daily release, set the repo variable
`RELEASE_AUTOMATION` to `off`; this also stops the automatic tag and the workflow pins.
By hand are only:

- a start before that time: `gh workflow run prepare-release.yml -R agentage/kit` (`-f dry_run=true`
  only prints);
- a minor or major version: open the PR by hand. After its merge the rest runs in the same way.

The release PR:

- A package gets a new version when a commit after the tag of its current version changed a file
  that it ships, or, for the apphost, when a shell that it carries is new. The path decides, not the
  scope. `app` counts for the extension and both shells, `logs` for the extension, `shell-core` for
  both shells.
  The files decide, not the commit type: a `test` or `docs` commit that also changes shipped code
  counts. Only `chore` commits do not count (`chore(deps)` does), so a template or cli pin never
  starts a release, and the chain cannot loop. A `chore` commit that changed shipped code is in no
  release: the run names it in a warning. Use `fix` or `feat` for shipped code.
- The bump is always a patch, also for a `feat`. A breaking commit (`!`) ends the run red: a kit
  minor moves ranges and fixtures here and in the cli, so it is a PR by hand. To release it as a
  patch, dispatch with `-f bump=patch`.
- The run is green and opens nothing when no package changed, when a `chore(release)` PR is open, or
  when a current version has no tag (`v<version>` or `@agentage/<name>@<version>`) yet. After 24
  hours in one of the last two states the run is red: the release is stuck.
- The changelog lines are the commit titles. To write better ones, push a commit to the PR branch
  before it merges. A commit that merges while the PR is open ships in the new version of its
  package, with no line; when its package has no new version in the PR, the next release takes it.

The tag, for each `chore(release)` commit on master:

- The title must name the new versions of the commit, else the run is red and starts nothing.
- With a new extension version it pushes `v<version>`. Without one it dispatches `release.yml`
  ("Non-extension packages"). It never moves a tag, and it does nothing when the tags exist.
- It reads only the last commit of a push. A squash merge is one commit.

Stop both: `gh variable set RELEASE_AUTOMATION -R agentage/kit --body off`. Set it to `on` to
start it again. An open PR still merges: `gh pr merge <number> -R agentage/kit --disable-auto`.

Recovery:

- The PR is red: close it, fix the cause on master and dispatch again.
- The merge has no tag and no release run: run the Auto-tag run of that commit again
  (`gh run rerun <id> -R agentage/kit`). When the title was wrong, do step 3 by hand.
- `no tag yet` for a package other than the extension: its release run failed ("When a release run
  fails"). When the version is on npm already, a new run makes no tag. Then do it by hand:
  `git tag <tag> <release commit> && git push origin <tag>`.

## Release order, kit to template

A kit change reaches new extensions in this order. Steps 1 to 3 are done by the
workflows above, or by hand; the rest starts by itself. A red run or a red PR stops
the chain there: find the cause, then start that step again.

1. Kit release PR (`chore(release): extension X.Y.Z`): set `version` in
   `packages/<name>/package.json` and add a line on the change to `packages/<name>/CHANGELOG.md`.
   `scripts/check-bumps.mjs` refuses a version that moves with no other change in its package.
2. Set the same version in `package-lock.json` by script, not with `npm version -w` or
   `npm install`: both remove the `libc` fields from the lock. A `JSON.parse` and
   `JSON.stringify(lock, null, 2)` round trip keeps the file as npm writes it:
   `node -e "const fs=require('fs'),l=JSON.parse(fs.readFileSync('package-lock.json'));l.packages['packages/<name>'].version='X.Y.Z';fs.writeFileSync('package-lock.json',JSON.stringify(l,null,2)+'\n')"`
3. Merge the PR when CI is green. The tag goes on the merge commit. By hand (only the owner, or an
   agent that the owner asks): `git tag vX.Y.Z <merge commit> && git push origin vX.Y.Z`.
4. The job `Start the cli release` of `release.yml` runs when the tag run published
   `@agentage/extension` and no package is held. It dispatches `prepare-release.yml` in
   `agentage/cli` with `kit=X.Y.Z`: the cli pins that kit and releases itself. When the run also
   published a new `@agentage/apphost`, it adds `apphost=<version>`. When only this job is
   red, run it again (`gh run rerun <id> --failed`), or dispatch by hand:
   `gh workflow run prepare-release.yml -R agentage/cli -f kit=X.Y.Z`.
5. The cli release dispatches `chain.yml` in this repo with `cli=<version>`. It waits for npm, then
   opens or updates one PR in each repo of its list, on the branch `chain/pin-<repo>`:
   - this repo: `@agentage/cli` in `template/package.json` and `template/package-lock.json` (and
     `@agentage/extension` and `engines.agentage` for a kit minor). The template lock is the one
     place of the cli version: kit CI (`Template create`) and the template `release.yml` take the
     cli from it. `create` copies `template/` from master at once.
   - each consumer repo: the kit and cli pins and locks of the folders in `extensions/`.

   With the kit pin, the chain moves `@agentage/components` to the version that the pinned
   `@agentage/extension` names as its peer. It moves `@agentage/widget` and the other public kit
   packages to their newest version. It changes only entries that a folder already has.

   The order: the template PR and the `agentage/examples` PR come first. When the `examples` PR is
   merged, the chain goes on to `agentage/host-platform`, `agentage/host-admin` and `agentage/web`.
   When it is closed, or not merged in 30 minutes, the run ends red and opens nothing there. After
   the merge, run the failed jobs again.
   - A repo with a row that follows the latest release on a real host stays out of the list. Today
     that is `agentage/host-core`: `market` and `logs` on `core`.
   - `agentage/project-factory` is off the list: it pins `copilot-sdk` 2.0.4, the new apphost needs
     2.0.16, so its PR would be red. It joins when that pin moves.
   - These three repos get a PR only for a kit newer than the one a folder pins. A cli-only release
     opens nothing there: each PR there releases extensions.
   - Excluded folder: `extensions/factory` of `agentage/project-factory`, held on an old kit
     (`.github/release-hold` there). The list is `EXCLUDED` in `scripts/chain/pins.mjs`.

A release of `@agentage/apphost` alone does not start the chain: pin it in the cli by hand.

The Chain workflow by hand: `gh workflow run chain.yml -R agentage/kit -f cli=X.Y.Z`
(`-f dry_run=true` only prints, for every repo, with no wait). It arms auto-merge only in a repo that has required status checks
and allows auto-merge; else the PR stays open with a warning. It never lowers a pin, and it leaves a
chain PR with a second commit alone. To add a consumer, add a line to the `consumers` matrix.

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
`release.yml` on master. `auto-tag-on-merge.yml` does it. By hand: `gh workflow run release.yml -R agentage/kit --ref master`. It publishes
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
