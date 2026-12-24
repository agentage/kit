# @agentage/extension

![agentage kit: your code uses the kit and runs on an app host](https://github.com/agentage/kit/raw/master/docs/banner.svg)

The extension kit of agentage. You write each part of an extension as one `create(ctx)` function.
The kit owns the server, the port, `/health`, auth, the store and the images. It also holds the
build tool that the `agentage extension` commands run. It is for extension authors.

```bash
npm install @agentage/extension express zod
```

Since 0.30.13 an exchange token that auth made from a personal token keeps the id of that token (the signed claim `pat`). `tokenIdOf` returns it, and a revoke of the personal token refuses the exchange token too (`docs/parts.md`).

Since 0.30.12 the request log samples machine routes (`/.well-known/*` and `/api/{id}/openapi.json`): 1 of 1000 good, fast reads leaves a row, with `agentage.sample_rate`. Errors and slow reads always leave a row (`docs/parts.md`, "Logs and spans").

Since 0.30.11 `/health` writes the event `health.checks` on its first probe, then at most once in 5 minutes: the name and the state of each check, with no error text (`docs/parts.md`, "Logs and spans"). You change no code for it.

Since 0.30.10 `check` accepts any `@agentage/components` 0.x from 0.21 (`>=0.21.0 <1.0.0`) in an app part.

Since 0.30.9 `check` accepts `@agentage/components` `^0.28` in an app part, and the test databases of `createTestContext` remove their temp folders on close and on exit.

Since 0.30.8 the manifest key `agentage.app.order` takes 0 to 10000 (it was 0 to 1000; the default stays 1000), so an app can sit after the apps with the default order (`docs/parts.md`).

Since 0.30.7, a package that declares a git database (with no store, or a git store) gets the `git` binary and the writable `/data` volume in its images and in `up --docker`, and `ctx.dataDir` gives the folder (`docs/parts.md`, "Data folder"). `ctx.store.gitRoot` is as before. `createGithubApp` lets a part act as a GitHub App (`docs/extension-package.md`, "GitHub App helper"). A route takes `raw: true` to get `req.rawBody`, with `verifySignature` for a signed webhook, and `ctx.egress.env()` gives the proxy env for a child process (`docs/parts.md`).

Since 0.30.6, the api, mcp and worker part images of `build` and `up` also carry `migrations/` for a package that declares a database, so `up --docker` runs the migrations of its local databases with no store.

Since 0.30.5, the one container image carries `migrations/` for a package that declares a database (not only for a store that migrates), so the migrate job of a package with databases and no store has its sets to post.

Since 0.30.4, the manifest takes the optional key `agentage.app.shell` (`["extensions"]`), and `@agentage/extension/app` has `useAppPreferences` and `useAppShell().extensions`. Both are optional: an app without them is as before.

Since 0.30.3, a part refuses an actor token on its routes.

Since 0.30.2, `AGENTAGE_PARTS` (for example `worker`) makes the one image run only the named server parts, so the worker can run as its own service. An own worker (`parts.worker.own`) gets `git` and a `/work` folder in its image. Nothing changes without them.

Since 0.30.1, a plain `admin` scope on a session exchange token passes the route rules of an extension, and `coreAsCaller` in `@agentage/extension/core` calls the core as the caller. The worker part may ask for its own service, and `ctx.work` with `workPath` gives it a work folder. All of it is optional: nothing changes for an extension that does not use it.

Since 0.30.0, a part named in `system.parts` runs work for a user who granted the extension: `ctx.runAs(sub, { run }, fn)` and `ctx.grantFor(sub)` (`docs/extension-package.md`). In the cloud each SQL call carries a short actor token of auth, from the key in `AGENTAGE_ACTOR_KEY_FILE`; on the daemon it acts for the signed-in user only; `up --docker` gives a dev key and a grants file. `agentage extension check` warns about a user column in the shared store (`data-store-user`, allow per table with `agentage.hostData`) and refuses a global database with `share: write`.

Since 0.29.0, the manifest takes `agentage.icon` and `agentage.color`: the look of an extension, which goes into the release record, the discovery document and the row of the host document (`docs/parts.md`). A record without them is still valid.

Since 0.28.2, `agentage extension up --docker` serves `ctx.db()` per caller from a per-user volume: with `AGENTAGE_LOCAL_DB_DIR` beside an http dev issuer, each token `sub` gets its own SQLite, PGlite and git folders. `down --keep-data` keeps that volume too. See `docs/tool.md`.

Since 0.28.1, `agentage.app.pages` declares pages that have no `nav` row (paths with a leading `/`, a final `/*` allows all below); `isKnownPage` of `@agentage/extension/host` tells whether a path is a page of an app row. See `docs/build-an-extension.md`.

Since 0.28.0 the per-user data API is complete: the manifest key `databases` declares the databases of an extension, and `ctx.db()` opens them as SQLite, Postgres or git handles, in a local app host and through the data service (`docs/data-service.md`). A git database can declare `force: true`: the data service then admits a push that is not a fast-forward to `refs/heads/main` only, and audits each use. `admin(reason, { user })` reaches the data of one user, `agentage.app.nav` takes groups, and `migrate` posts the files of a Postgres database.

Since 0.27.0, the host document carries the top-level `primary`, and an api part can declare root routes: `ctx.rootRoute(path, { summary, produces }, render)` answers an exact path at `/` of the container with GET and HEAD, the body as it is.

Since 0.26.2, `migrate` stores the files of `migrations/sqlite/<name>/` of each own SQLite database in the data service, when the job gets `AGENTAGE_DATA_URL` and `AGENTAGE_DATA_MIGRATE_KEY_FILE` (`docs/part-image.md`, the migrate job). Its JSON line gains `sqlite`, the names of those databases.

Since 0.26.1, `check` accepts `@agentage/components` `^0.25` and `^0.26` in an app part, and the exact peer is 0.26.0.

Since 0.26.0, `ctx.db()` is a client of the data service in the cloud (SQLite, postgres and git types), and the local `ctx.db()` follows the same rules. Extensions name the kit `^0.26`.

A part is one folder in `src/`. This MCP part, from the extension template, serves the tool
`{id}_echo` on `POST /mcp`:

```ts
import { type McpContext } from '@agentage/extension';
import { z } from 'zod';

export function create(ctx: McpContext) {
  ctx.tool(
    'echo',
    {
      description: 'Echo a message back',
      scope: 'read',
      input: z.object({ msg: z.string().min(1).max(200) }),
      output: z.object({ msg: z.string() }),
    },
    async ({ msg }) => ({ msg: `pong ${msg}` })
  );
}
```

The kit names each tool `{id}_{name}`, with one underscore.

Start a new extension with `npx @agentage/cli extension create my-ext app api`: it pins this kit for you.
The parts after the id are separated by spaces.

An app part needs `@agentage/components` in `>=0.21.0 <1.0.0`: `check` refuses other ranges. The optional peer stays exact, so a newer minor needs an npm `overrides` entry.
This library replaces `@agentage/design-system`.

The `ctx` of the cli and server parts carries `setting`, `secret` and `db`, and the manifest has `share`, `uses` and `databases`.

A PGlite data folder of another PostgreSQL major (for example one made by PGlite 0.5) is refused with `DATA_VERSION` and left unchanged.

`check --write` writes the contract files in the format of the extension's own prettier, and a `surface` failure names the command that fixes it.

`startTestServer({ create, scopes: ['write'] })` runs the token check with a test caller that holds those scopes. In an app, `useAppHost().fetch(path, init)` gives the `Response` of the app's own api, with its status and headers.

The app test host exports the helpers `mount`, `click`, `type`, `pick` and `cleanup`. The subpaths `config/eslint`, `config/vitest`, `config/prettier` and `config/tsconfig.*.json` hold the config presets of an extension. The lint tools that the eslint preset loads are dev dependencies of the extension, not peers of the kit, so a production install does not get them.

A `{core}` setting value resolves to the core address, and `extension up` passes `AGENTAGE_CORE_URL` on to the local run.

- The subpaths, the core client, the check report and secrets:
  [docs/extension-package.md](https://github.com/agentage/kit/blob/master/docs/extension-package.md).
- Every part kind: [docs/parts.md](https://github.com/agentage/kit/blob/master/docs/parts.md). The tool:
  [docs/tool.md](https://github.com/agentage/kit/blob/master/docs/tool.md). The whole kit: the
  [kit README](https://github.com/agentage/kit#readme).

License: MIT
