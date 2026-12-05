# template

Start here: [Build an extension](https://github.com/agentage/kit/blob/master/docs/build-an-extension.md), the one page to build and check this extension.

An agentage extension: one npm package that adds its parts to agentage. `agentage extension create`
made this repo. Each part is one folder in `src/`.

You need Node 22 or newer (`npm ci` can print `EBADENGINE` for the test tool `jsdom` on 22.21 or older; harmless), npm 10 or newer and git. `up --docker` also needs Docker.

## Quick start

```bash
npm ci
npm run verify                  # type-check, lint, format, test, build, check: PASS template <version>
git init -b master && git add -A && git commit -m "feat: template extension"
```

Use `npx agentage` in this folder: it runs the cli version that `package.json` pins. A global
`agentage` can be older. `up` needs one git commit; `build` needs a clean tree. More:
[when up or build stops](docs/run-locally.md#when-up-or-build-stops).

### Run it on your machine

```bash
npx agentage extension up       # runs this folder on the local daemon, reloads each change
npx agentage extension down     # removes it from the daemon again
```

`up` runs the parts on the daemon at `127.0.0.1:4243`, with no token. Each saved change in `src/`
reloads it.

<!-- part:mcp -->

The mcp tools are at `/mcp/template`.

<!-- /part:mcp -->

`up --docker` runs the release images instead, as a deployment does. It needs the ports 4280 and
4281 free and prints `ready N parts healthy` when it is done:

```bash
npx agentage extension up --docker
npx agentage extension down     # removes the containers, the network and the volume
```

<!-- part:api -->

With the api part, call it through the gateway before `down`:

```bash
curl -s localhost:4280/api/template/ping
```

<!-- /part:api -->

### Call it

<!-- part:api -->

- `GET /api/template/ping` is public and answers 200 with `pong`. `openapi.json` lists every route.
- A route with scope `read`, `write` or `admin` answers 401 without a token.

<!-- /part:api -->
<!-- part:mcp -->

- The MCP tools are at `POST /mcp`, named `template_<name>`. `template.mcpc.json` lists them.

<!-- /part:mcp -->
<!-- part:cli -->

- The command `agentage ping` calls the api route `/ping`.

<!-- /part:cli -->

The calls of each part and their answers: [docs/parts.md](docs/parts.md). Health and logs:
[docs/run-locally.md](docs/run-locally.md#health-and-logs).

## What it serves

<!-- part:pages -->

- pages, `src/pages`: `/` shows the id, the version and the commit.

<!-- /part:pages -->
<!-- part:ui -->

- ui, `src/ui`: the widgets of `src/ui/index.ts`, custom elements named `<template-name>`.

<!-- /part:ui -->
<!-- part:api -->

- api, `src/api`: the routes under `/api/template/`, with the public `GET /api/template/ping`.

<!-- /part:api -->
<!-- part:mcp -->

- mcp, `src/mcp`: the tools, served as `template_<name>`.

<!-- /part:mcp -->
<!-- part:worker -->

- worker, `src/worker`: the jobs, each on a five-field cron in UTC.

<!-- /part:worker -->
<!-- part:store -->

- store, `migrations/`: postgres. Each file applies once, in order. A file in `seeds/` runs once, on an empty store.

<!-- /part:store -->
<!-- part:cli -->

- cli, `src/cli`: the commands of `agentage.commands` in `package.json`.

<!-- /part:cli -->
<!-- part:app -->

- app, `src/app`: the shell page `/template`, built only from `@agentage/components`.

<!-- /part:app -->

What each part does, part by part: [docs/parts.md](docs/parts.md).

With the api or the mcp part, `npm run verify` writes the contract files (`openapi.json`,
`template.mcpc.json`). Commit them: CI refuses a contract that is not committed.

## Release

A merge to master is the release. `.github/workflows/release.yml` runs
`agentage extension release --changed`. When the extension changed since its last tag, it gets a
date version such as `2026.1122.1` and the tag `template@<version>`. The run pushes the images and
attaches the records `agentage-container.json` and `agentage-extension.json` to the GitHub release.
A change only in a root `*.md` file, `docs/` or `.github/` releases nothing; `.release-ignore`
adds more patterns.

Do not raise the version in `package.json` by hand. A fix is a new merge: never move a tag.

The package is private (`"private": true`), so a release never publishes it to npm. To publish on
purpose: add `release.yml` of this repo as the trusted publisher of the name on npmjs.com, remove
`"private": true` from `package.json`, and merge. The next release publishes the package.

## Deploy

A release deploys nothing. An operator adds the id and the version to an app host. The app host
then serves `/api/template/...` and `/mcp/template` at its own address. More:
[CLAUDE.md](CLAUDE.md#6-the-deployment-row).

## For agents

Read [CLAUDE.md](CLAUDE.md) first: the rules for a change, where each fact lives, and what CI
checks. Run `npm run verify` before each push: it ends with `agentage extension check`.

## License

[MIT](LICENSE).
