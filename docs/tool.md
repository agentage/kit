# The tool: build, up, token

Words used here:

- **Record**: the build file that lists a release's images by digest (`.agentage/record.json`).
- **Sealing**: the check rule that part code may not read `process.env`, call `listen()` or name an absolute agentage URL.

The paths below are relative to the root of this repo. `--dir <ext>` names the extension folder.
The default is the current folder. Inside an extension, `npx agentage extension <command>` runs the
same tool. In a package script, `agentage-extension <verb>` is the same tool (the kit's `bin`), for
example `agentage-extension types --check`. `build` and `up` need Docker. The extension must be a git checkout with a commit.

```bash
node packages/extension/dist/tool/cli.js build [--push] [--dir <ext>] [--registry <host/owner>]
node packages/extension/dist/tool/cli.js build --container [--push]  # one image, the api part
node packages/extension/dist/tool/cli.js up [--dir <ext>]       # agentage extension up --docker
node packages/extension/dist/tool/cli.js app [--dir <ext>]      # dist/app only, no Docker
node packages/extension/dist/tool/cli.js down [--keep-data]
node packages/extension/dist/tool/cli.js token --scope probe:read
node packages/extension/dist/tool/cli.js types [--check] [--owner <dir>]
```

`build` runs these steps in order:

1. Validate the manifest and run the package's `npm run build`. With the app part, write
   `dist/app` (below).
2. Run the seven check rules (`tool/check.ts`, `tool/rules/`). Any problem stops the build before an
   image. A manifest problem stops the later rules.
3. Build one image per part (pages, ui, api, mcp, worker), tagged
   `ghcr.io/agentage/{id}-{part}:{version}`.
4. With `--push`, push the images and write `dist/agentage-extension.json` (images by digest,
   tools, commands, widgets, the store and its migration count, the OpenAPI path).

The seven rules:

| Rule       | Checks                                                                                                                                                           |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `manifest` | the `agentage` block is valid; a problem here stops the later rules                                                                                              |
| `entries`  | `npm run build` ran (`dist/` exists); each part is built and exports only `create`; no export holds part code                                                    |
| `surface`  | the committed `openapi.json` and `{id}.mcpc.json` equal what the code serves; each agent file fits them (below)                                                  |
| `stack`    | dependency ranges fit express 5, zod 4, `@modelcontextprotocol/server` 2 and the kit range in `engines.agentage`; an older kit minor from `0.12` up is a warning |
| `store`    | migrations apply on a real postgres; `check` skips it without Docker                                                                                             |
| `sealing`  | no `process`, no `listen()`, no absolute agentage URL; a part imports only its own folder and `src/lib` (type-only imports are exempt)                           |
| `data`     | the migration SQL and the manifest, read as text (below)                                                                                                         |

### Agent files

An agent file is `src/agents/<name>.agent.md`: YAML front matter, then the prompt. `check` reads these files; the runner library runs them (below).

Set `parts.agents: true` in the manifest and add `src/agents` to the npm `files` list, so the published package has the files. The `surface` rule refuses:

- the key with no agent file, and an agent file with no key;
- a `files` list that leaves out `src/agents`.

It also refuses an agent file when:

- a tool is not in the committed `{id}.mcpc.json`;
- a tool has no `readOnlyHint: true` in its annotations, and the file has no `writes` key or has `writes: none`;
- a limit is over 50 turns, 600 seconds or 100 credits;
- `name` is not the file name, or two files have the same `name`;
- the front matter has an unknown key;
- a value is not on one line: write a list as `[a, b]` and a map as `{ a: 1 }`.

`name`, `title`, `description` and `tools` are required. `model` is `fast`, `balanced` (default) or `strong`.
`cloud` is `false` (default) or `true`. `true` says that the agent may run on a cloud app host. `false` says that it runs only on the machine of the user.
The default of `limits` is `{ turns: 12, seconds: 120, credits: 20 }`. A tool name has no `{id}_` prefix.

### Run an agent

`@agentage/extension/agents` is the runner library of a host: `createRunner({ engine, store })`, an in-memory store and a fake engine.
`createDirectEngine({ beforeCall?, afterCall?, fetch? })` is an engine for a model endpoint with the chat-completions wire format. It takes tools of kind `handlers` only.
A `beforeCall` that throws stops the run before the request. `afterCall` follows each request and gets its tokens. The engine reports no credits, so only turns and seconds limit its runs.
`runner.start(spec, run?)` gives the run id and a handle; `newRunId()` makes an id before the start. `runner.subscribe(run, listener, after)` gives the events with a `seq` over `after`.
Each event has `type`, `seq` (from 1) and `at` (ISO time). A run has exactly one final event, and no event follows it.

| Event            | Fields                                                                                |
| ---------------- | ------------------------------------------------------------------------------------- |
| `run.started`    | `run`, `agent`, `version`, `hash`, `where`, `model { provider, name }`                |
| `message.delta`  | `text`                                                                                |
| `message`        | `text`                                                                                |
| `tool.started`   | `call`, `tool`, `args`                                                                |
| `tool.completed` | `call`, `ok`, `ms`                                                                    |
| `input.required` | `request`, `kind` (`review`, `question`)                                              |
| `usage`          | `turns`, `toolCalls`, `toolErrors`, `tokensIn`, `tokensOut`, `credits`: totals so far |
| `run.completed`  | `output`, `usage` (final)                                                             |
| `run.failed`     | `error` (`model`, `tool`, `limit`, `engine`, `internal`), `message`, `usage` (final)  |
| `run.cancelled`  | `reason?`, `usage` (final)                                                            |
| `run.expired`    | `limit` (`turns`, `seconds`, `credits`), `usage` (final)                              |

The runner enforces the limits, not the engine. A run may use all of a limit: it expires on the first `usage` over it.
An engine sends `usage` when a turn starts, with that turn counted. A limit of 12 turns gives 12 turns, and the run expires at the start of turn 13. The last `usage` event and the final `usage` then say 12 turns, because the run did not do turn 13. The seconds also count while a run waits for input.

`sourcesOf(output, events)` checks the notes that an answer names; it calls no model. It takes each path that ends with `.md` in a code span or as the target of a Markdown link, but no web address.
It gives `[{ path, read }]`, each path once. `read` is true when a tool call of the run that succeeded got exactly this path as a top-level string argument. A note that the run saw only in a search result is not read.

### Serve agent runs

`createAgentRoutes(deps)` (`@agentage/extension/internal`) gives an express router with the `/agent` paths of the daemon ([daemon.md](daemon.md)), for a service with its own runs.
The bodies, status codes, error codes and event stream are the same. The app that mounts the router must end with the kit's `errorHandler`.

- `agents` gives the rows and one agent by name. `runner` gives the events of a live run. `engine` gives `meta.engine`.
- `callerOf(req)` names the caller, or throws a refusal. `runsOf(caller)` gives the store and the notes that this caller may read. Each read, stream, answer and cancel asks it first.
- `start(ask)` starts the run and resolves when the store has its first event. It must keep the runs of one `Idempotency-Key` apart for each caller.
- `refuseStart(ask)` runs before each start. A result `{ status, code, message, retryAfter? }` is the answer, and `start` is not called.
- `guard` is a request handler before each path of one extension.

`createAgentRuns(deps)` (same import) gives the `runner` and the `start` that the routes need, and a `stop` for the shutdown. It writes each record to the store that `runsOf(caller)` gives; give the routes the same function.

- `engineOf` is asked once for each run. The engine makes and removes the folder that `workDirOf(run)` names; `idle()` lets `stop` wait for that.
- `keyScopeOf(caller)` separates the `Idempotency-Key` values of the callers. Keys are kept in this process for 10 minutes.
- `historyOf(caller)` gives and keeps the turns of a session. `maxSeconds` can lower the `seconds` of a run, for example to the life of a token.

### Serve the own agents

On a cloud app host the service of the `api` part serves the runs of its own agents, after one call in `create`: `ctx.agents.serve({ engineOf, stateOf, runsOf, refuseStart?, historyOf?, maxSeconds?, maxLive?, modelLabelOf? })`.
The daemon runs the agents itself, so there the call does nothing. An image of one part does not serve them.
The host document then lists the agents of the extension ([part-image.md](part-image.md)).

- Each function gets the caller: `sub`, `scopes` and `secondsLeft` of the token. A read needs `<id>:read`; a start, an answer and a cancel need `<id>:write`.
- `engineOf(agent, caller)` gives the engine and the model of one run. `stateOf(caller)` gives `meta.engine`. `runsOf(caller)` gives the store and the notes of this user only: the same ones at each call.
- A tool call of a run has the checks of a `tools/call` over MCP. The tools, the store and the engine work as the caller until the run ends, so `ctx.db()` works in them.
- A run ends after 240 seconds at most, and 20 seconds before its token ends. `maxSeconds` can only lower this.
- The service can give and keep the earlier turns of a `session` with `historyOf(caller)`; the kit does not limit them. The kit makes no work folder.
- `modelLabelOf(agent)` gives a short display label of the model. The rows of `GET /agent/{id}` carry it as `modelLabel`; the host document does not have it.

A start is a 409 `AGENT_NOT_CLOUD` when the file has no `cloud: true`. It is a 401 `TOKEN_ENDS_SOON` under 30 seconds of token life. It is a 429 `TOO_MANY_RUNS` over `maxLive` (default 2) live runs. `maxLiveOfCaller` is the most live runs of one caller, with no limit when left out; a start over it is a 429 `TOO_MANY_RUNS`. `refuseStart` adds its own refusals, for example a budget.

A worker can serve them in place of the api part: make the same call in `create` of the `worker` part. With `AGENTAGE_PARTS=worker` the paths, the checks and the limits are the same, on the port of the worker.

- The worker checks the token of each request itself.
- The tools stay in the main service. `AGENTAGE_MAIN_URL` gives its address, and each tool call goes there with the token of the caller. Without the address the worker does not start. A process that also runs the `mcp` part, or a package with none, needs no address.
- A start is a 503 with `Retry-After` when the main service does not list the tools in 5 seconds.
- `ctx.db()` works in `runsOf`, `historyOf` and the engine as in the api part. It needs no `ctx.runAs`.
- The document of the worker does not list the agents.

The app host sends the requests for the agents to the main service. `ctx.agents.forward()` in the `api` part hands them to the own worker. A part calls `serve` or `forward`, and only once. This `api` part chooses with a setting that the extension declares:

```ts
export const create = (ctx: ApiContext) => {
  if (ctx.settings['runs.inWorker'] === true) ctx.agents.forward();
  else ctx.agents.serve(agentsOf(ctx));
};
```

- `AGENTAGE_WORKER_URL` gives the address of the worker, for example `http://<id>-worker:8080`.
- The main service checks the token and the scope first. The worker checks them again and owns the runs, the state and the limits.
- The events pass with no delay and no time limit after the start of the answer. When a stream breaks, the run goes on: read `.../events` again with `Last-Event-ID`.
- With no address, or when the worker does not accept a connection in 2 seconds or start its answer in 30 seconds, a request is a 503 `UNAVAILABLE` with `Retry-After: 5`. The other routes and the tools go on. With no address the log has one warning at the start.
- The document of the main service lists the agents from the agent files, also when the worker is away.
- In one process with the `worker` part, `forward` mounts nothing: the `serve` of the worker answers.
- Run one copy of the worker. Its live runs and idempotency keys are in the memory of its process.

A stop of the process first cancels the live runs, then drains the open requests. Each run gets its record and `run.cancelled` with the `reason` `the process stopped`.

### The `data` rule

The rule reads `migrations/*.sql` and `migrations/postgres/<name>/*.sql` (postgres), and `migrations/sqlite/<name>/*.sql` (SQLite), as text.
A small tokenizer skips comments and string literals and reads inside dollar-quoted bodies, so a
`DO` block or a function cannot hide a statement from the postgres and SQLite rules (`data-store-user`
and `data-global-user` read only top-level `CREATE TABLE` and `ALTER TABLE`). It needs no database. The runtime checks of the
data service are the boundary; these rules are an early warning, and a clean result is no proof.

| Id                  | Severity | Finds                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `data-policy`       | problem  | postgres: the policy `agentage_owner` dropped, altered or recreated; `DISABLE` or `NO FORCE ROW LEVEL SECURITY`                                                                                                                                                                                                                                                                                                                            |
| `data-privilege`    | problem  | postgres: `SECURITY DEFINER`; `SET ROLE`, `RESET ROLE`, `SET SESSION AUTHORIZATION`; `set_config` or `SET` of an `agentage.` name; `CREATE`/`ALTER ROLE` or `USER`; `GRANT` of an `agentage_` role                                                                                                                                                                                                                                         |
| `data-truncate`     | problem  | postgres: `TRUNCATE` (row security does not cover it)                                                                                                                                                                                                                                                                                                                                                                                      |
| `data-view`         | problem  | postgres: a view with no `security_invoker`, and any materialized view                                                                                                                                                                                                                                                                                                                                                                     |
| `data-sqlite`       | problem  | SQLite: `ATTACH`, `DETACH`, `VACUUM INTO`, `load_extension`, `PRAGMA` (the authorizer refuses them)                                                                                                                                                                                                                                                                                                                                        |
| `data-reference`    | warning  | both: `REFERENCES`: a reference can reveal that a row of another user exists; put `owner_sub` in the key                                                                                                                                                                                                                                                                                                                                   |
| `data-global-write` | problem  | manifest: a database with `global: true` and `share: write`: only the owner extension writes global data                                                                                                                                                                                                                                                                                                                                   |
| `data-store-user`   | warning  | store (`migrations/*.sql`): `CREATE TABLE` or `ALTER TABLE ... ADD`/`RENAME ... TO` of a column named `user`, `user_id`, `user_sub`, `owner`, `owner_id`, `owner_sub`, `sub`, `account`, `account_id` or `email`: user data goes to a database of users (`ctx.db`). Host data (an audit row) is allowed per table by `agentage.hostData: { "<table>": "<reason, 10 to 200 characters>" }`. It becomes an error after the platform data cut |
| `data-global-user`  | warning  | a `global` database (`migrations/<engine>/<name>/`): a column of the same list: a global database holds map data only                                                                                                                                                                                                                                                                                                                      |

`npm run check:fixtures` shows one fixture refused per rule. Under `build` the `store` rule needs
Docker and fails without it (`tool/rules/store.ts`).

Each image is multi-stage `node:26-alpine` with `npm ci --omit=dev`, `USER node` and a
`HEALTHCHECK` on `127.0.0.1`. It carries only `dist/{part}` and `dist/lib`. The api image also
carries `openapi.json`, `migrations/` and the migrate entry `node dist/store/migrate.js`. Seeds
never ship in an image.

`build --container` runs the same first two steps, then builds one image, tagged
`ghcr.io/agentage/{id}:{version}`. Its entry is the kit host `dist/host/main.js` on port `8080`
(see [Host one extension](part-image.md#host-one-extension)). The host runs the api, mcp and
worker parts in one process. A package with none of them is refused. The build prints one line,
`runs: api, mcp, worker; skipped: pages, ui`, and the result has `container.runs` and
`container.skipped`. The `cli` part is not an image part, so it is not listed.

The image carries `dist/`, `openapi.json` and `migrations/`. Compiled tests, source maps and
`dist/agentage-*.json` stay out. A postgres store adds PGlite and a `/data` volume. The PGlite
version is the exact one in the package lock, else the copy the kit resolves; a range is refused.

With `--push` it writes `dist/agentage-container.json`: the record with `image` (`{id}@sha256:...`)
in place of part images. The labels name no part. The release record and the part images do not
change.

`up` runs these steps:

1. Build the same images and write `.agentage/record.json` from the local digests.
2. Render one compose file. It holds postgres 18 (migrate job first, `seeds/` mounted) and a dev
   token issuer on `localhost:4281`. It also holds a Traefik gateway on `localhost:4280` and one
   container per part. A git store, or the data folder of a git database (`ctx.dataDir`), is the
   volume `store` at `/data`, shared by every part but ui;
   the gateway sends `/files/{id}/` (git smart HTTP) to the api part. As on the app host, `/mcp/{id}`,
   `/connector/{id}` and their `/.well-known/oauth-protected-resource/...` documents go to the mcp part;
   bare `/mcp` and `/connector` stay for the e2e docker and next targets.
   A package with `databases` gets the volume `db` at `/db` (a one-shot `db-owner` job gives it to
   `node`) and `AGENTAGE_LOCAL_DB_DIR=/db` on api, mcp and worker. `ctx.db()` there needs no data
   service: each user of the dev issuer (the token `sub`) has the daemon layout under `/db/<sub>/<id>/`
   (SQLite, PGlite, git); in `ctx.runAs` a SQL call first gets a token for its verb from the dev issuer and opens the folder of the `runAs` user (a git database is `NOT_ALLOWED` there); no user is `NO_CALLER` (a global sqlite database of an extension with `system` is the one `_global` file and needs no caller); a shared name, or a global one with no such grant, is `UNDECLARED`, as in the
   cloud. PGlite is one process on one folder, so the first of api, mcp, worker serves postgres
   (`AGENTAGE_LOCAL_DB_POSTGRES=on`); the others get `UNAVAILABLE`. A postgres database needs PGlite in
   the image (today: a package with a postgres store); a git database gets git in the image.
   A worker that asks for `work` (`parts.worker.work.sizeMb`) gets a tmpfs of that size at `/work`
   (owned by `node`, empty at each start) and `AGENTAGE_WORK_DIR=/work`, the worker service only.
   `up` does not run an egress proxy: the network of the worker stays open.
   A manifest with a system grant (`system: { scopes, parts }`) gets `ctx.runAs` as in the cloud:
   `up` writes an actor key once (`.agentage/secrets/actor-key`, mounted only in the granted parts
   with `AGENTAGE_ACTOR_KEY_FILE`, and in the issuer) and, once, `.agentage/actor/grants.json`
   (`{ "*": [the grant scopes] }`: every dev user is granted). The dev issuer answers
   `/account/actor-token` and `/account/actor-grant` with the shapes of auth and reads the file on
   each call: `"<sub>": []` removes the grant of that user, so the next mint (at most 5 minutes
   later for a held token) is `CONSENT_NEEDED`. The kit runs the same token code as in the cloud.
3. Print one line per step, ending `ready N parts healthy`.

Each working copy is its own compose project (`agentage-{id}-{8 hex of the folder}`). `up`
refuses while another copy holds 4280 or 4281, and names that copy. `down` removes this copy's
project only; `--keep-data` keeps the store and `db` volumes.

A git store can have more than one writer process: the api and mcp parts here, and the same on an
app host. The kit holds no lock across containers (each part's store lock is in its own `/tmp`).
The guard is the store's own compare-and-swap on `update-ref`, with bounded retries
(memory-core), so a concurrent write never loses an update.

`token` mints a dev token: `aga_` plus an EdDSA JWT, `{id}:{verb}` scopes, valid 1 hour. `--scope`
is required. The parts of `up` check it like a deployment's. The issuer also takes `ttlSeconds`,
`aud` and `POST /revoke { jti }`.

`types` writes `src/agentage-env.d.ts`. It merges the manifest's keys into the kit's empty
interfaces `Settings`, `Secrets`, `SettingMap`, `SecretMap` and `Databases`. It reads the manifest
of each owner that `uses` names as data, never as code. It looks in each `--owner` folder first
(repeat the option or give a comma list), then in `node_modules` up the tree. A used key that is
missing or not shared stops it with a `UsesError` (`OWNER_NOT_FOUND`, `KEY_NOT_FOUND`,
`NOT_SHARED`, `WRITE_ON_READ`). `--check` writes nothing and exits 1 when the file differs.

Every docker, git and npm call has a timeout (`tool/timeouts.ts`). No call retries, so a re-run
is safe. The cli runs the same code as `agentage extension check|build|down|token` and `up --docker`
through `@agentage/extension/tool`. Its plain `up` runs the working copy on the daemon.

## The app bundle

`app` (and `build` for a package with the app part) bundles `src/app/index.tsx` with esbuild and
compiles its Tailwind classes. It writes these files to `dist/app`:

| File              | What                                                                                                                      | Cache     |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------- | --------- |
| `app-<hash>.js`   | the bundle; `react`, `react/jsx-runtime`, `react-dom`, `react-dom/client` and `@agentage/extension/app` stay bare imports | immutable |
| `app-<hash>.css`  | the Tailwind utilities that `src/app` uses; no preflight, no theme variables                                              | immutable |
| `index.js`        | `export { default } from './app-<hash>.js'`                                                                               | no-cache  |
| `chunk-<hash>.js` | code of an `import()`, one file or more; the shared imports stay bare here too                                            | immutable |
| `app.json`        | `{ "entry": "app-<hash>.js", "css": "app-<hash>.css", "chunks"?: ["chunk-<hash>.js"] }`, read by the host                 | no-cache  |

- Code that the app loads with `import()` goes to its own `chunk-<hash>.js`, beside the entry. The
  browser fetches it only when the app calls the `import()`. Code that both use goes to a chunk that
  the entry imports. An app with no `import()` is one file, and `app.json` has no `chunks`.
- An `import()` can fail: a deploy replaces the container, and its new image has no old chunks. An
  app catches the error (an error boundary around `React.lazy`) and tells the user to load the page again.
- The app cannot load `src/app/index.tsx` itself with `import()`: the build stops.
- The build keeps the files of the previous build: an open page can still import them.
- `esbuild`, `postcss`, `@tailwindcss/postcss`, `tailwindcss` and `@agentage/components` are
  required for an app part (the extension template adds them as dev dependencies). The tool takes
  the extension's own copy first, then the copy beside the kit. If one is missing, the build stops
  at once and names it.
- The `@agentage/components` tokens, imported as reference, give utilities such as `bg-primary`.
  They read the shell's variables; the sheet holds no values of its own.
- `appBuilder(dir)` from `@agentage/extension/tool` keeps esbuild warm: `rebuild()` on each save,
  `dispose()` at the end.
