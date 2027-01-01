# Changes of `@agentage/extension`

What a user of the package sees, by version. A version with no note is not listed. The [releases](https://github.com/agentage/kit/releases) list every commit.

## 0.30.30

- Internal changes only.

## 0.30.29

- maxLiveOfCaller limits the live runs of one.

## 0.30.28

- Limit the wait for the worker's answer in the forward.

## 0.30.27

- Internal changes only.

## 0.30.26

- Serve an extension through a version mismatch.
- A part with no store does not warn 'store unavailable'.
- Name method, version and client on a refused MCP line.

## 0.30.25

- A fault in modelLabelOf does not break the agent list.

## 0.30.24

- Internal changes only.

## 0.30.23

- Forward agent requests to the own worker.
- Read the signed claim sources of a caller.
- Serve agent runs in a worker part.
- Call the tools of an extension over http.

## 0.30.22

- An extension that serves its agents lists them in its own discovery document for a host program that asks with the header `x-agentage-agents` (`docs/part-image.md`).
- `GET /agent/{id}/_runs` lists the runs of the caller across the agents of one extension, on the local app host and on a service (`docs/daemon.md`, "Agent runs").

## 0.30.21

- An agent file takes `cloud: true` for an agent that may run on a cloud app host; the default is `false` (`docs/tool.md`).
- `agentageOptionalSecrets` in `package.json` names the secrets that a host may leave with no value: the part starts, and a read gives `undefined` (`docs/extension-package.md`).
- `createDirectEngine` of `@agentage/extension/agents` runs agents against a chat-completions model endpoint with no child process (`docs/tool.md`, "Run an agent").
- `@agentage/extension/internal` has `createAgentRoutes`: the `/agent` run paths of the daemon, for a service with its own runs (`docs/tool.md`, "Serve agent runs").
- `ctx.agents.serve` in an `api` part serves the runs of the own agents at `/agent/<id>` on a cloud app host (`docs/tool.md`, "Serve the own agents").
- The container image now ships the agent files of the extension.
- `@agentage/extension/internal` has `createAgentRuns`: the start of agent runs, for a service that uses `createAgentRoutes` (`docs/tool.md`, "Serve agent runs").
- The merged endpoint handler of `@agentage/extension/internal` passes a `RATE_LIMITED` failure of the tool list on to its caller.

## 0.30.20

- The app build puts code that an app loads with `import()` in its own `chunk-<hash>.js`, so a page loads it only when the app asks for it. The host serves a chunk with the immutable cache header. An app with no `import()` builds to the same files as before (`docs/tool.md`, "The app bundle").
- An app that loads `src/app/index.tsx` itself with `import()` is a build error.

## 0.30.19

- `/mcp/<id>` and `/connector/<id>` refuse a batch with more than 8 `tools/call` messages, or with two requests of one id: a 400 with the JSON-RPC error -32600, and no call of it runs (`docs/parts.md`, "Limits of an MCP request").
- A body over 1 MB on these paths is a 413 with a JSON-RPC error, not the envelope.
- A host document repeats `app.shell` only for an id that the manifest lets ask for it.

## 0.30.18

- `runner.start(spec, run?)` takes a run id that `newRunId()` made before the start, and a `RunHandle` can have `stopped`, which settles when the engine process is gone (`docs/tool.md`).
- The runner keeps an empty message of a failed engine result and ends a run with one final event in each edge case.
- `RunSpec.history` gives an engine the earlier turns of a session, and `sourcesOf` lists the note paths of an answer with the ones that the run read (`docs/tool.md`).
- A run reports no more turns than its limit: the turn that the limit stops is not counted in `usage`.
- An MCP part lists only the tools that the token may call, so a read token sees no write tool (`docs/parts.md`).
- A host serves `description` of the package and of each tool, and the host document repeats them (`docs/part-image.md`). A host program on an older kit refuses such a document: release the program first, then the extensions.
- The contracts hold the answers and files of the local daemon and the discovery document of a site (`docs/extension-package.md`).
- `isSharedError(err, code)` tests an error of the kit when the host loads its own copy (`docs/ctx.md`).

## 0.30.17

- The events, ports and run store of an agent run are exported for a runner.

## 0.30.16

- The host can serve one MCP endpoint for many extensions: the internal exports that the app host program uses for `/mcp`.
- The kit checks `parts.agents` and the agent files, and discovery lists the agents.

## 0.30.15

- The manifest key `"analytics": "ga4"` opens the security policy of the pages and api parts for Google Analytics 4. Without the key both policies are unchanged (`docs/parts.md`, "Analytics").
- A pages part sends `public, max-age=31536000, immutable` for a file under `/_next/static/`. All other files stay `no-cache`.
- `ctx.connectorInfo` gives the connector at `/connector/<id>` its name, title, site, instructions and cache hints (`docs/parts.md`, "The connector profile").

## 0.30.14

- The cloud client of `ctx.db()` sends the request id in the `agcid` header. The log rows of the data service then carry the id of the part request.
- The JSON schemas in `schemas/` describe every manifest key.

## 0.30.13

- An exchange token that auth made from a personal token keeps the id of that token (the signed claim `pat`). `tokenIdOf` returns it, and a revoke of the personal token refuses the exchange token too (`docs/parts.md`).

## 0.30.12

- The request log samples machine routes (`/.well-known/*` and `/api/{id}/openapi.json`): 1 of 1000 good, fast reads leaves a row, with `agentage.sample_rate`. Errors and slow reads always leave a row (`docs/parts.md`, "Logs and spans").

## 0.30.11

- `/health` writes the event `health.checks` on its first probe, then at most once in 5 minutes: the name and the state of each check, with no error text (`docs/parts.md`, "Logs and spans"). You change no code for it.

## 0.30.10

- `check` accepts any `@agentage/components` 0.x from 0.21 (`>=0.21.0 <1.0.0`) in an app part.

## 0.30.9

- `check` accepts `@agentage/components` `^0.28` in an app part, and the test databases of `createTestContext` remove their temp folders on close and on exit.

## 0.30.8

- The manifest key `agentage.app.order` takes 0 to 10000 (it was 0 to 1000; the default stays 1000), so an app can sit after the apps with the default order (`docs/parts.md`).

## 0.30.7

- A package that declares a git database (with no store, or a git store) gets the `git` binary and the writable `/data` volume in its images and in `up --docker`, and `ctx.dataDir` gives the folder (`docs/parts.md`, "Data folder"). `ctx.store.gitRoot` is as before.
  - `createGithubApp` lets a part act as a GitHub App (`docs/extension-package.md`, "GitHub App helper"). A route takes `raw: true` to get `req.rawBody`, with `verifySignature` for a signed webhook, and `ctx.egress.env()` gives the proxy env for a child process (`docs/parts.md`).

## 0.30.6

- The api, mcp and worker part images of `build` and `up` also carry `migrations/` for a package that declares a database, so `up --docker` runs the migrations of its local databases with no store.

## 0.30.5

- The one container image carries `migrations/` for a package that declares a database (not only for a store that migrates), so the migrate job of a package with databases and no store has its sets to post.

## 0.30.4

- The manifest takes the optional key `agentage.app.shell` (`["extensions"]`), and `@agentage/extension/app` has `useAppPreferences` and `useAppShell().extensions`. Both are optional: an app without them is as before.

## 0.30.3

- A part refuses an actor token on its routes.

## 0.30.2

- `AGENTAGE_PARTS` (for example `worker`) makes the one image run only the named server parts, so the worker can run as its own service. An own worker (`parts.worker.own`) gets `git` and a `/work` folder in its image. Nothing changes without them.

## 0.30.1

- A plain `admin` scope on a session exchange token passes the route rules of an extension, and `coreAsCaller` in `@agentage/extension/core` calls the core as the caller. The worker part may ask for its own service, and `ctx.work` with `workPath` gives it a work folder.
  - All of it is optional: nothing changes for an extension that does not use it.

## 0.30.0

- A part named in `system.parts` runs work for a user who granted the extension: `ctx.runAs(sub, { run }, fn)` and `ctx.grantFor(sub)` (`docs/extension-package.md`). In the cloud each SQL call carries a short actor token of auth, from the key in `AGENTAGE_ACTOR_KEY_FILE`; on the daemon it acts for the signed-in user only;
  - `up --docker` gives a dev key and a grants file. `agentage extension check` warns about a user column in the shared store (`data-store-user`, allow per table with `agentage.hostData`) and refuses a global database with `share: write`.

## 0.29.0

- The manifest takes `agentage.icon` and `agentage.color`: the look of an extension, which goes into the release record, the discovery document and the row of the host document (`docs/parts.md`). A record without them is still valid.

## 0.28.2

- `agentage extension up --docker` serves `ctx.db()` per caller from a per-user volume: with `AGENTAGE_LOCAL_DB_DIR` beside an http dev issuer, each token `sub` gets its own SQLite, PGlite and git folders. `down --keep-data` keeps that volume too. See `docs/tool.md`.

## 0.28.1

- `agentage.app.pages` declares pages that have no `nav` row (paths with a leading `/`, a final `/*` allows all below); `isKnownPage` of `@agentage/extension/host` tells whether a path is a page of an app row. See `docs/build-an-extension.md`.

## 0.28.0

- The per-user data API is complete: the manifest key `databases` declares the databases of an extension, and `ctx.db()` opens them as SQLite, Postgres or git handles, in a local app host and through the data service (`docs/data-service.md`).
  - A git database can declare `force: true`: the data service then admits a push that is not a fast-forward to `refs/heads/main` only, and audits each use. `admin(reason, { user })` reaches the data of one user, `agentage.app.nav` takes groups, and `migrate` posts the files of a Postgres database.

## 0.27.0

- The host document carries the top-level `primary`, and an api part can declare root routes: `ctx.rootRoute(path, { summary, produces }, render)` answers an exact path at `/` of the container with GET and HEAD, the body as it is.

## 0.26.2

- `migrate` stores the files of `migrations/sqlite/<name>/` of each own SQLite database in the data service, when the job gets `AGENTAGE_DATA_URL` and `AGENTAGE_DATA_MIGRATE_KEY_FILE` (`docs/part-image.md`, the migrate job). Its JSON line gains `sqlite`, the names of those databases.

## 0.26.1

- `check` accepts `@agentage/components` `^0.25` and `^0.26` in an app part, and the exact peer is 0.26.0.

## 0.26.0

- `ctx.db()` is a client of the data service in the cloud (SQLite, postgres and git types), and the local `ctx.db()` follows the same rules. Extensions name the kit `^0.26`.
