# template

Start here: [Build an extension](https://github.com/agentage/kit/blob/master/docs/build-an-extension.md), the one page to build and check this extension.

An agentage extension: one npm package that adds pages, a widget, an API, MCP tools, a job,
terminal commands and an app to agentage. `agentage extension create` made this repo. Each part is
one folder in `src/`; the `store` part is `migrations/` and `seeds/`. Delete the lines of this
README about the parts you did not keep.

You need Node 22 or newer, npm 10 or newer and git. `up --docker` also needs Docker.

## Quick start

```bash
npm ci
npm run verify                  # type-check, lint, format, test, build
npx agentage extension check    # PASS template <version> conforms (6 rules)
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

`up` runs the api, the mcp tools (`/mcp/template`) and the worker on the daemon at
`127.0.0.1:4243`, with no token. Each saved change in `src/` reloads it.

`up --docker` runs the release images instead, as a deployment does. It needs the ports 4280 and
4281 free and prints `ready N parts healthy` when it is done:

```bash
npx agentage extension up --docker
T=$(npx agentage extension token --scope template:write)
curl -s -H "Authorization: Bearer $T" -H 'content-type: application/json' -d '{"text":"hi"}' localhost:4280/api/template/notes
curl -s -H "Authorization: Bearer $T" localhost:4280/api/template/notes
npx agentage extension down     # removes the containers, the network and the volume
```

### Call it

- `POST /api/template/notes` with a write token adds a note; an empty `text`, 400.
- `GET /api/template/notes` with a token lists the caller's notes, newest first.
- `GET /api/template/ping` is public and answers 200 with `pong`.
- A protected route without a token answers 401.
- The MCP tools `template_list_notes` (read) and `template_add_note` (write) are at `POST /mcp`, with the same token.
- The command `agentage notes` lists your notes.

`openapi.json` lists the routes and `template.mcpc.json` lists the tools. More:
[answers](docs/run-locally.md#answers) and [health and logs](docs/run-locally.md#health-and-logs).

## What it serves

- pages, `src/pages`: `/` shows the id, the version and the commit.
- ui, `src/ui`: the widget `<template-notes>`, a tile that loads the latest notes with the tool `template_list_notes`.
- api, `src/api`: `GET /api/template/notes` (scope `template:read`), `POST /api/template/notes` (scope `template:write`) and `GET /api/template/ping` (public). Without the store part, the notes live in memory.
- mcp, `src/mcp`: the tools `template_list_notes` (scope `template:read`) and `template_add_note` (scope `template:write`). The part has its own copy of the notes seam, `src/mcp/notes.ts`.
- worker, `src/worker`: the job `count-notes`, daily at 04:17 UTC: it logs the count of notes, or a skip without the store part.
- store, `migrations/` and `seeds/`: postgres, the table `notes`. A seed runs once, on an empty store.
- cli, `src/cli`: `agentage notes` lists your notes through the api.
- app, `src/app`: the shell page `/template`, the screen Notes. It lists your notes (`GET /notes`), has a `Select` for the limit and a form that adds a note (`POST /notes`). It shows the message of the api when the text is refused. It is built only from `@agentage/components`.

After you change a route or a tool, write the contracts again:

```bash
npm run build && npx agentage extension check --write && npm run format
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
checks. Run `npm run verify` and `npx agentage extension check` before each push.

## License

[MIT](LICENSE).
