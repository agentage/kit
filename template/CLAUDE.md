# CLAUDE.md - rules for changing this extension

Start here: [Build an extension](https://github.com/agentage/kit/blob/master/docs/build-an-extension.md).
It has the create command, the parts, the route and app rules, the tests, the check loop and the
done list. This page adds only what that page does not say.

Humans start at [README.md](README.md): the start steps, running on a laptop, calling it and the
release. This page is for the agent that changes the code. Do not repeat the README here.
The deployed proof of the same shape is the probe extension in [agentage/examples](https://github.com/agentage/examples) (`extensions/probe`).
The kit is the library `@agentage/extension` that owns the server. Its rules, and those of the
widget kit `@agentage/widget`, are in their npm READMEs.

## Where facts live

- Start steps, running on a laptop, calling it, health and logs: `README.md` "Quick start", "Run it on your machine", "Call it"; health and logs: `docs/run-locally.md` "Health and logs".
- What each part does and its folder: `README.md` "What it serves".
- The manifest, commands, settings and secrets: the `agentage` block of `package.json`.

<!-- part:api -->

- Routes, scopes, status codes: `openapi.json` (generated; never edit by hand).

<!-- /part:api -->
<!-- part:mcp -->

- MCP tools and their inputs: `<id>.mcpc.json` (generated; never edit by hand).

<!-- /part:mcp -->
<!-- part:store -->

- Database tables and migration rules: `migrations/`, `seeds/`; the rules are in section 3 below.

<!-- /part:store -->

- CI jobs and the `MIN_EXECUTED` floor: `.github/workflows/ci.yml`. Release rules and refusals: `.github/workflows/release.yml`, `README.md` "Release".
- How a release goes live: `README.md` "Deploy", sections 6 and 7 below.
- The target design (the extension model, the app host, the app shell): the north star in the agentage product vault, `projects/architecture/`. Do not copy it into this repo.

Read the file named here before you read `src/`.

## 1. What an extension is

- An extension is one npm package. The `agentage` block of `package.json` is its manifest: the
  id, the parts, the commands, the settings and the secrets.
- A part is one folder in `src/`. Each exports `create(ctx)` only.

<!-- part:ui -->

- The ui part exports `widgets` too.

<!-- /part:ui -->
<!-- part:app -->

- The app part (`src/app/index.tsx`) exports a default root component for the shell.

<!-- /part:app -->

- The kit owns the server, `/health`, auth, the store pool, the scheduler and the images. You
  write only the part code.

The part table is in [README.md](README.md#what-it-serves).

## 2. Start

The start steps are in [README.md](README.md#quick-start). After `create`:

- The create command and its parts: [Build an extension](https://github.com/agentage/kit/blob/master/docs/build-an-extension.md#1-create).
- `create` deletes the folders and contracts of the parts you drop, and writes your id into every
  text file. When you keep fewer than all parts, it also sets `MIN_EXECUTED` in `ci.yml` to `1`.
- An extension lives in its own repo, or as the folder `extensions/<id>` in a shared repo. The
  agentage extensions use the shared repos `host-core`, `host-platform` and `examples`. The default
  branch is `master`.
- Replace the notes example with your feature (the checklist in [Build an extension](https://github.com/agentage/kit/blob/master/docs/build-an-extension.md#9-replace-the-notes-example)), and set `description` in `package.json`.
- `MIN_EXECUTED` in `ci.yml` is the gate's floor, the fewest tests the gate must run (the gate is
  the shared end-to-end suite, in a private repo). `25` fits all eight parts. With fewer parts
  `create` sets it to `1`: after the first green run, set it to the count of the gate.

## 3. Write parts

- A part imports only its own folder and `src/lib/`. Each image carries `dist/{part}` and
  `dist/lib` only. `src/manifest.test.ts` and the `sealing` rule refuse a cross-part value import; a type-only import is allowed.
- Put code that two parts share in `src/lib/`, with its test beside it. `create` removes a `src/lib`
  file (and its test) that no kept part imports.
- Never use these in `src/`: `listen()`, the `process` global (or an import of it), an absolute
  agentage URL, a symlink, a dependency on another extension. The `sealing` rule of
  `agentage extension check` scans for them.
- The kit checks the token before a route runs. A part needs no token check.
- Each part has its tests beside it in `src/{part}/`. One part can go without breaking another.
- Test only the lines you wrote: `check` and the kit's own tests cover the rest.

<!-- part:api -->

- api: the route rules are in [Build an extension](https://github.com/agentage/kit/blob/master/docs/build-an-extension.md#3-the-api-part).
  A part that calls `route()` and also returns a router is refused.
- The api reads and writes notes only through `notesOf` in `src/lib/notes.ts`: the store when
  `ctx.extension.store` is set, else memory. Without a store, `/ping` does not query.
- `openapi.json` is a committed contract, generated from the routes. `check` compares it to the
  code. The command that writes it again, and the coverage floor: [Build an extension](https://github.com/agentage/kit/blob/master/docs/build-an-extension.md).

<!-- /part:api -->
<!-- part:mcp -->

- mcp: give each tool a `scope` beside its schemas. The kit names it `{id}_{name}`.
- `template.mcpc.json` is a committed contract, generated from the tools. `check --write` writes it again.

<!-- /part:mcp -->
<!-- part:api+mcp -->

- The api part and the mcp part share the notes seam and schemas in `src/lib/`. A change there changes both.

<!-- /part:api+mcp -->
<!-- part:app -->

- app: the UI is built from `@agentage/components`. Look in the catalog
  first: <https://components.next.agentage.io>. Compose from its components and pattern pages
  before you write local UI. Fix a missing or wrong component with a pull request in
  `agentage/components`, not with a local copy, and say the gap in the reply. Do not use
  `@agentage/design-system` in new work. A prototype or an HTML draft uses the same tokens and
  scale. Scale, props and names: the `CLAUDE.md` of `agentage/components`.
- The app screen (`src/app/index.tsx`) is the model for a write from the app: `useAppHost().api` with `method: 'POST'`, the JSON header and a JSON body, never `fetch`. Its tests are `src/app-part.test.tsx`: keep them there, `create` prunes only that file and `src/app/` with the part.

<!-- /part:app -->
<!-- part:ui -->

- ui: the widget is built from `@agentage/components` too; look in the catalog first: <https://components.next.agentage.io>.

<!-- /part:ui -->
<!-- part:store -->

- store: add a numbered file in `migrations/`. Never edit a migration that ran.

<!-- /part:store -->

Replace the notes example in this order (the file list is in [Build an extension](https://github.com/agentage/kit/blob/master/docs/build-an-extension.md#9-replace-the-notes-example)):
edit, `npm run format`, `npm run build && npx agentage extension check --write`, `npm run verify` (it ends with `check`).
A test caller with a scope: `startTestServer({ create, caller: { sub: 'usr_a', scopes: ['template:write'] } })`.

## 4. The loop on a laptop

The commands are in [README.md](README.md#run-it-on-your-machine). Rules for the agent:

- Run `npm run verify` before every push: it ends with `npx agentage extension check`. After a
  route or tool change it is red until `npm run build && npx agentage extension check --write`.

<!-- part:ui -->

- `npm run test:e2e` runs the widget test in a browser (axe WCAG A/AA). It needs `up` running and
  Chromium: `npx playwright install chromium`.

<!-- /part:ui -->

- `up` runs the folder on the daemon and reloads each saved change. `up --docker` runs the release
  images, postgres with your migrations, a dev issuer (4281) and a gateway (4280) laid out like
  `next` (the shared test environment). Both write `.agentage/` (ignored).
- CI runs the same steps with `up --docker`, then the e2e gate: `npm run e2e -- template gate docker`
  in the shared end-to-end suite. The gate needs your row in its `extensions.json` (section 6). It never retries.

## 5. Release

- A merge to master is the release ([README.md](README.md#release)). `release.yml` runs `agentage extension release --changed`.
- The release attaches two records to the GitHub release: `agentage-extension.json` (the part
  images by digest) and `agentage-container.json` (the one image an app host runs).
- A package with `"private": true` is never published to npm.
- The first publish of a new npm name waits for the owner's approval. Then add `release.yml` as
  the trusted publisher on npmjs.com.
- A re-run only retries npm; a moved tag is refused. A fix is a new merge. Never move an `<id>@*` tag.
- `agentage extension release` refuses the id of the repo this one was copied from, and passes for every other id.

## 6. The deployment row

An extension runs where an operator lists it. These touches are outside this repo. Each is one
small PR or one owner action.

- `apphosts` `<host>/installation.json`: a row `{ "id": "{id}", "version", "store", "expose": { "api": "public" } }`.
- `apphosts` `build.json`: `sources.{id}` (the source repo), `parts.<host>.{id}`, `stores.<host>.{id}`, and `secrets` when needed.
- `e2e` `extensions.json`: `{ "id": "{id}", "token": "GATE_TOKENS", "targets": ["docker", "next"] }`.
- The `GATE_TOKENS` secret (owner): a `"{id}"` entry, the bearer your gate sends on `next`.
- The auth service's scopes (owner): the id in `EXTENSION_IDS`.

<!-- part:api -->

- The notes routes declare `{id}:read` and `{id}:write`, so the scopes row is needed.

<!-- /part:api -->

- The `installation.json` row puts the extension on an app host: one service at
  `{app host}/api/{id}/...` and `{app host}/mcp/{id}`. A row names an exact release; `"track": "latest"` makes it float.
- Every id needs an entry in `build.json`: `sources` lists the repos of its releases, `parts` the part kinds a
  release may have and `stores` the stores a row may use. A release that asks for more is refused until a person widens the list.
- The gate row in `e2e` `extensions.json` has `repo` and `dir` of the extension.
- The steps and the schema: `apphosts` `docs/installation.md`. The owner creates the repo, publishes the first release, mints the tokens and sets the secrets.

## 7. Operate

- A merge to master of `apphosts` or of the estate deploys `next`. The deploy applies the stacks, checks each part's
  `/health`, then runs your gate: `npm run e2e -- {id} gate next`.
- Read a red run of the estate deploy (the owner has access). The run names the part and the check.
  A part logs JSON lines with the request's `agcid`: search for it.
- A release goes live so:
  - A merge to master runs `release.yml`: the date version, the images, the records and the package.
  - The market lists the version.
  - A floating row (`"track": "latest"` in `installation.json`): the `cloud` extension opens a PR in `apphosts` that changes the version. It merges by itself and the deploy to `next` runs. A red deploy is reverted by a PR.
  - A row with an exact version (a pin: the version never moves by itself) changes only by a PR to its file.

## 8. What the platform promises

- The kit checks the token and the declared scope before your route or tool runs.
- The gateway of `up --docker` serves `/`, `/ui/{version}/`, `/api/{id}/` and `/mcp`. It drops the `Cookie` header.
- The estate runs the migrations as a job before the rollout. A release never restarts the store.
- The same smoke and contract gate runs for every extension in the e2e registry.
- A kit minor reaches this repo through the daily Dependabot group PR (01:07 UTC). Merge it when CI is green.
