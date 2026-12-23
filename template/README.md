# template

An agentage extension: one npm package that adds its parts to agentage. `agentage extension create` made this repo. To build it, read [Build an extension](https://github.com/agentage/kit/blob/master/docs/build-an-extension.md) and [CLAUDE.md](CLAUDE.md).

```bash
npm ci
npm run fix                     # formats, fixes lint and writes the contract files; commit what it changed
npm run verify                  # PASS template <version>; it only checks and changes no file; CI runs it
git init -b master && git add -A && git commit -m "feat: template extension"
npx agentage extension up       # runs this folder on the local daemon at 127.0.0.1:4243, no token
```

Use `npx agentage` in this folder: it runs the cli version that `package.json` pins. `npx agentage extension down` removes the extension from the daemon. More: [docs/run-locally.md](docs/run-locally.md).

## What it serves

<!-- part:api -->

- api, `src/api`: the routes under `/api/template/`, with the public `GET /api/template/ping`.

<!-- /part:api -->
<!-- part:mcp -->

- mcp, `src/mcp`: the tools, served as `template_<name>`.

<!-- /part:mcp -->
<!-- part:ui -->

- ui, `src/ui`: the widgets of `src/ui/index.ts`, named `<template-name>`.

<!-- /part:ui -->
<!-- part:worker -->

- worker, `src/worker`: the jobs, each on a five-field cron in UTC.

<!-- /part:worker -->
<!-- part:store -->

- store, `migrations/`: postgres. Each file applies once, in order.

<!-- /part:store -->
<!-- part:cli -->

- cli, `src/cli`: the commands of `agentage.commands` in `package.json`.

<!-- /part:cli -->
<!-- part:app -->

- app, `src/app`: the shell page `/template`.
  A page with no nav row is declared in `agentage.app.pages` of `package.json` (a list such as `["/theming", "/docs/*"]`; not set here). With that key every other path answers 404. It needs `@agentage/extension` ^0.28.1.

<!-- /part:app -->

What each part answers: [docs/parts.md](docs/parts.md).

## Release

A merge to master is the release. A deploy needs the rows in [CLAUDE.md](CLAUDE.md#the-deployment-row).

[MIT](LICENSE).
