# template

Start here: [Build an extension](https://github.com/agentage/kit/blob/master/docs/build-an-extension.md), the one page to build and check this extension.

An agentage extension: one npm package that adds its parts to agentage. `agentage extension create`
made this repo. Each part is one folder in `src/`.

You need Node 22 or newer, npm 10 or newer and git. `up --docker` also needs Docker.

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
T=$(npx agentage extension token --scope template:write)
curl -s -H "Authorization: Bearer $T" -H 'content-type: application/json' -d '{"text":"hi"}' localhost:4280/api/template/notes
curl -s -H "Authorization: Bearer $T" localhost:4280/api/template/notes
```

<!-- /part:api -->

### Call it

<!-- part:api -->

- `POST /api/template/notes` with a write token adds a note; an empty `text`, 400.
- `GET /api/template/notes` with a token lists the caller's notes, newest first.
- `GET /api/template/ping` is public and answers 200 with `pong`.
- A protected route without a token answers 401.

<!-- /part:api -->
<!-- part:mcp -->

- The MCP tools `template_list_notes` (read) and `template_add_note` (write) are at `POST /mcp`, with the same token.

<!-- /part:mcp -->
<!-- part:cli -->

- The command `agentage notes` lists your notes.

<!-- /part:cli -->
<!-- part:api -->

`openapi.json` lists the routes.

<!-- /part:api -->
<!-- part:mcp -->

`template.mcpc.json` lists the tools.

<!-- /part:mcp -->

More: [answers](docs/run-locally.md#answers) and [health and logs](docs/run-locally.md#health-and-logs).

## What it serves

<!-- part:pages -->

- pages, `src/pages`: `/` shows the id, the version and the commit.

<!-- /part:pages -->
<!-- part:ui -->

- ui, `src/ui`: the widget `<template-notes>`, a tile that shows the latest notes.

<!-- /part:ui -->
<!-- part:ui+mcp -->

- ui and mcp: the widget loads the notes with the tool `template_list_notes`.

<!-- /part:ui+mcp -->
<!-- part:api -->

- api, `src/api`: `GET /api/template/notes` (scope `template:read`), `POST /api/template/notes` (scope `template:write`) and `GET /api/template/ping` (public). The notes live in the store part when you keep it, else in memory. The routes reach them through `notesOf` in `src/lib/notes.ts`.

<!-- /part:api -->
<!-- part:mcp -->

- mcp, `src/mcp`: the tools `template_list_notes` (scope `template:read`) and `template_add_note` (scope `template:write`). They use the same seam, `src/lib/notes.ts`.

<!-- /part:mcp -->
<!-- part:worker -->

- worker, `src/worker`: the job `count-notes`, daily at 04:17 UTC: it logs the count of notes, or a skip without the store part.

<!-- /part:worker -->
<!-- part:store -->

- store, `migrations/` and `seeds/`: postgres, the table `notes`. A seed runs once, on an empty store.

<!-- /part:store -->
<!-- part:cli -->

- cli, `src/cli`: `agentage notes` lists your notes through the api.

<!-- /part:cli -->
<!-- part:app -->

- app, `src/app`: the shell page `/template`, the screen Notes. It lists your notes (`GET /notes`), has a `Select` for the limit and a form that adds a note (`POST /notes`). It shows the message of the api when the text is refused. It is built only from `@agentage/components`.

<!-- /part:app -->

With the api or the mcp part: after you change a route or a tool, write its contract again
(`openapi.json`, `template.mcpc.json`). Until you do, `npm run verify` is red:

```bash
npm run build && npx agentage extension check --write
```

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
