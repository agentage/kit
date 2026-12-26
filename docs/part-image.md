# Run a part image

A part image is the container image `build` makes for one part. A deployment sets these values
when it runs the image. The audience (`AGENTAGE_AUDIENCE`) is the host a token is valid for: one host, or `*.{domain}`.

| Setting                                                   | Meaning                                                                                                                              |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Entry                                                     | `node node_modules/@agentage/extension/dist/runtime/main.js <part>`; port `3000` (`PORT` overrides)                                  |
| `/api/{id}/*`, `/api/v1/*`                                | the api part's routes; the `/api/v1` prefix stays during the move                                                                    |
| `GET /llms.txt` and its declared siblings                 | a root route of the api part (`ctx.rootRoute`): the exact path, GET and HEAD, the body as it is ([docs/parts.md](parts.md))          |
| `GET /api/{id}/caller`                                    | the caller's own `sub` and scopes, where tokens are checked ([below](#host-one-extension))                                           |
| `/health`                                                 | loopback only (the container `HEALTHCHECK`, an operator on the node); `404` from any other address                                   |
| `/.well-known/agentage-extension.json`                    | the record at `/run/agentage/agentage-extension.json` (`AGENTAGE_RECORD_FILE`), the host, `serves` and `app` ([below](#discovery))   |
| `AGENTAGE_ORIGIN`                                         | the deployment's origin; pages and ui take it from the request without it                                                            |
| `AGENTAGE_SETTINGS`                                       | JSON of setting values over the manifest defaults                                                                                    |
| `AGENTAGE_STORE_URL` / `_FILE`                            | the store, opened as in the host ([Estate stores](#estate-stores-in-the-host)); postgres also takes the URL or libpq `PG*` variables |
| `AGENTAGE_DATA_DIR`, `AGENTAGE_RUN_DIR`                   | a git store or a git database: its folder (`/data/store` in the image, with `git`; `ctx.dataDir`) and the folder of its store lock   |
| `AGENTAGE_ISSUER`, `AGENTAGE_AUDIENCE`, `AGENTAGE_ORIGIN` | required for api and mcp. Without them the part does not start. It also does not start when its host is not in the audience.         |
| `AGENTAGE_ISSUER`, `AGENTAGE_AUDIENCE` on pages           | CSP script-src, connect-src add these hosts; helmet's style-src keeps 'unsafe-inline'                                                |
| `AGENTAGE_LOCAL_DB_DIR`, `AGENTAGE_LOCAL_DB_POSTGRES=on`  | `up --docker`: `ctx.db()` from each user's folders there; `on` in the one part that serves postgres                                  |
| `AGENTAGE_DEV_ISSUER`                                     | set by `up` for the ui part only: its CSP then lets the harness reach the dev issuer                                                 |
| `Cookie` request header                                   | dropped before any handler; a part sets no cookie and its CORS carries no credentials                                                |

## Discovery

The discovery document says what this container serves. `serves` lists its part kinds; a host
lists every part it runs, and `app` when it serves the app bundle. `app` is then the nav row:
`{ title, icon?, order?, entry, css }`. The schema is strict, so a reader on an older kit refuses
the new keys. With no record mounted, a part lists its image only by digest; with an image by tag
it lists `{}`, as a host does.

A host also serves `description`, the `description` of `package.json`, and the `description` of each
tool. Both are optional and have 300 characters at most; a longer text is cut. The host document
repeats them. The build record has none, so its readers do not change. A host program on an older kit
refuses a document that has them: release the program first, then the extensions.

An app host combines these documents and its installation into
`/.well-known/agentage-host.json`: `host`, `kind`, `program` (on a cloud host: the version and commit of the program), `shell`, `primary` and one entry for each installed id.
The daemon adds `agents` to the entry of an enabled extension with `parts.agents`: `id` (`{id}/{name}`), `name`, `title`, `description`, `tools`, `model`, `writes`, `cloud`, `surface` and `hash` of each agent, never the prompt.
`writes` is true when the file has a write scope. A reader drops a key of an agent that it does not know, so a later key does not break it.
It reads the files of the package folder at each request. The key is optional, and a strict reader on an older kit refuses an entry that has it.
A cloud host lists the same rows for an extension that serves its agents ([tool.md](tool.md#serve-the-own-agents)). An agent with `cloud: false` is in the list, but a start of it is refused there.
The service gives them as `agents` of its own document, read once at its start, and only to a request with the header `x-agentage-agents`. The host program sends it. An older program does not, so it never gets a key that it would refuse.
A host with a shell names one primary extension. That extension overrides the default place of an
app: its pages are at `/` and `/<page>`, and its api part answers the files at `/`. A host with no
primary behaves as before. The primary row must exist, have a public app part and not be
disabled; the combine throws otherwise. The key is `primary` of [installation.json](installation.md).
`combineHost` (`@agentage/extension/contracts`, also `/host`) does it with no I/O and also gives the route table. An
id with no valid answer is `down` and has no route. A part routes only when a container serves it
and the installation exposes it. An answer for an id that is not installed is refused, and so is a second pages route. The caller can
set a row to `starting` or `failed`; with its last good document the entry keeps its `app` row and
has no route. A document with an old `/api/v{N}` openapi is refused, and so is a tool that is not
`{id}_{name}` of its own id. The old two-underscore form is refused since apphost 0.7.0. An answer can carry `expectedId`, the id its container was listed for;
an answer for another id is refused as `claims another id`. When some answer is listed for an id, an
answer with no `expectedId` for that id is refused as `not listed for this id`. A bad answer never throws. Only an
installation that gives an invalid host document (two rows of one id) throws.

JSON Schemas for the manifest, the build record, the discovery document, the host document,
`/health` and the envelope are in [`packages/extension/schemas`](../packages/extension/schemas). Regenerate them with
`npm run build && npm run schemas`.

## Host one extension

`@agentage/extension/host` exports `hostExtension(dir, opts)`. It runs every server part of the
package in `dir` on one app and one port: the api at `/api/{id}/*`, the mcp at `/mcp/{id}` and
the worker jobs. The parts share one store and one `/health`, which lists them in `parts`. The
jobs start after every `create` and stop before the store closes. With no token check,
`tools/list` is open. On `127.0.0.1` the host accepts only a local Host and Origin, at its own
port or at the port of `AGENTAGE_ORIGIN`. The daemon child and the one container run the entry
`node node_modules/@agentage/extension/dist/host/main.js`.

| Env                                    | Meaning                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PORT`                                 | the port, `8080` by default; `0` lets the OS pick, and the port goes to the parent over IPC                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `AGENTAGE_EXTENSION_DIR`               | the package folder, the current folder by default                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `AGENTAGE_DATA_DIR`                    | the PGlite folder of a postgres store; `<dir>.lock` holds the pid. Unset: in memory, a warn line                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `AGENTAGE_RUN_DIR`                     | the daemon's `run/{id}`: the store lock is `run/{id}/store.lock` there in place of `<dir>.lock`. Unset (the one container): `<dir>.lock`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `AGENTAGE_SETTINGS`                    | JSON of setting values over the manifest defaults                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `AGENTAGE_SHARED_SETTINGS`             | JSON of `shared.<key>` and used `<owner>.<key>` values, qualified. Absent: shared keys read their defaults, a used key throws `NO_VALUE`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `AGENTAGE_SECRETS_DIR`                 | one file per declared secret, `/run/secrets` by default. A shared or used secret is the file `<owner>.<name>`; a missing one throws `NO_VALUE` on read, never stops the start                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `AGENTAGE_ORIGIN`                      | `ctx.extension.origin`, `http://127.0.0.1:<PORT>` by default                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `AGENTAGE_ISSUER`, `AGENTAGE_AUDIENCE` | `ctx.platform` (`issuer`, `audience`), as in a part image; a value it lacks is `''`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `AGENTAGE_DRAIN_MS`                    | how long SIGTERM may drain before exit 1, `10000` by default                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `AGENTAGE_STORE_OPEN_MS`               | how long the store may take to open (and to close), `120000` by default; then the api starts and `/health` says the store is `unavailable` until it opens. Under the daemon it is the daemon's `healthMs` (raise both with `createDaemon({ healthMs })`, and `startMs` with it)                                                                                                                                                                                                                                                                                                                                                                                               |
| `AGENTAGE_STORE_URL_FILE`              | the estate's store: a file with a `postgres://` URL for a postgres store, an `http://` URL for a clickhouse store. Set, the host opens it in place of PGlite (never both); see [Estate stores in the host](#estate-stores-in-the-host)                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `AGENTAGE_PARTS`                       | a comma list of `api`, `mcp`, `worker`: this process runs only these parts. `worker` runs the jobs, `/health` and the agents it serves, with no api, mcp or app route. A name the package lacks, another name or a repeat refuses the start. Unset: every server part                                                                                                                                                                                                                                                                                                                                                                                                         |
| `AGENTAGE_WORK_DIR`                    | the work folder of the worker part (`ctx.work`, `workPath`); a container mounts it at `/work`. Unset: a call is `UNAVAILABLE`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `AGENTAGE_HOST_BIND=all`               | listen on every address. It needs a token check (`AGENTAGE_ISSUER`, `AGENTAGE_AUDIENCE`, `AGENTAGE_ORIGIN`) or `AGENTAGE_HOST_AUTH=off`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `AGENTAGE_USER_SUB`                    | set by the daemon from the signed-in cli (`auth.json`: the platform token of its `issuer`, else the issuer's get-session for the session bearer; no `issuer`, no user). On loopback every request acts as this user with `{id}:read` and `{id}:write`; an admin route stays anonymous. Trust: any local process that reaches the port acts as the user (browsers are blocked by the Host and Origin guard). The daemon reads `auth.json` every `userPollMs` (2 s): a sign-in or sign-out restarts the running children. Unset: no caller. The daemon also stores the user's databases in `data/<AGENTAGE_USER_SUB>/<extension>/sqlite/<name>/db.sqlite` (`_local` when unset) |

A child of the daemon (an IPC channel) serves `ctx.db()` through the daemon, which owns the SQLite
handle ([daemon.md](daemon.md#shared-values-and-databases)). The one container serves it
through the data service of its app host when the estate sets `AGENTAGE_DATA_URL` and
`AGENTAGE_DATA_KEY_FILE` (the service key, 32 to 256 hex, read once at start; one of the two
alone, or a bad key, stops the start). With neither it has no database (`UNAVAILABLE`).
On a local stack (`up --docker`, the local app host) `AGENTAGE_LOCAL_DB_DIR` beside an http dev
issuer serves each user (the token `sub`) from its own folders under that path, in the daemon layout,
with no data service; with the data env or an https issuer the part does not start. Each user of a
postgres database keeps one PGlite instance open (some hundred MB) for the life of the process: it
is for a few dev users, never for a real host.

In the cloud `ctx.db('<name>')` serves an own database of cloud type `sqlite`, `postgres` or `git`;
a `global` one (unless it is sqlite and the extension has `system`) and a used `<owner>.<name>` throw `UNDECLARED` for now. Each SQL call is one `POST
/v1/db/<name>/sql` with the service key and the bearer of the current request, so each user gets
their own file or rows (a global database of an extension with `system` sends the key and no bearer). A plain handle takes no user id: the user is the one of the token in scope.
Only `admin()` names one other user: see [the admin door](extension-package.md).

A worker part with the manifest grant (`system: { scopes, parts }`) works for one user with
`ctx.runAs` (see [extension-package.md](extension-package.md#ctxrunas)). The host gives such a part
`AGENTAGE_ACTOR_KEY_FILE` (the actor key, 32 to 256 lower-case hex, read on the first `runAs`; the estate secret
`apphost-<host>_<service>-actor_1` at `/run/secrets/actor-key`) and `AGENTAGE_ISSUER` (auth, where
the key mints). With no key, `runAs` throws `UNAVAILABLE` and says why; the part still starts.
A `postgres` handle has the same four methods; its values follow the type rule of
[data-service.md](data-service.md) (an `int8` over 2^53 is a `bigint`, `bytea` is a `Uint8Array`,
`bool`, ints and floats are values, any other type is its postgres text) and its `run` gives
`lastInsertRowid: 0` (use `RETURNING`). A `git` handle has `remote`: `url`, the smart HTTP URL of
the user's one repo (`/v1/git/<name>/repo.git`), and `headers()`, the service key and the bearer of
the request in scope, read at each call (no request is `NO_CALLER`). Give them to a git client as
`-c http.extraHeader=<name>: <value>`, or to `isomorphic-git` as `headers`. A first push makes the
repo; a fetch before it is a 404. Its SQL methods throw `NOT_ALLOWED`. With no request in scope (a worker) a call throws `NO_CALLER` and sends nothing.
The named repos of the same database ([Git](data-service.md#git)) have three more members on `remote`.
`repo(name)` is the smart HTTP URL of one named repo (`/v1/git/<name>/<repo>/repo.git`), for the same
`headers()`. `repos()` gives the names of the caller's named repos that hold a ref. `drop(name)` removes
one named repo. Both read the request in scope, as `headers()` does. A read verb lists; a drop needs the
write verb, or the answer is `FORBIDDEN`. A name that breaks the rule of the service is `BAD_NAME`.
The caps are checked before sending; a failed `all`, `get` or `repos()` is tried once more on a
connection error, a `run`, `batch` or `drop()` never; no answer in 60 s is `TIMEOUT`. The error codes are those of the
local handle, so the same code and tests run on both hosts.

Migrations of a cloud SQLite database reach the service through `POST /v1/migrate/<name>`: the
migrate key of the extension and `{ files: [{ name, sql }] }`, the whole set. The migrate job of the
image posts them ([below](#the-migrate-job-contract-for-the-estate)): with `AGENTAGE_DATA_URL` and
`AGENTAGE_DATA_MIGRATE_KEY_FILE` set, it posts the files of `migrations/sqlite/<name>/` of each own
SQLite database. Until then a user's file has no table of the package, and a call is `BAD_SQL`. The
service runs the set on an empty database first, then keeps the files; a user's file runs the pending
ones at its next open. A stored file is final (same content is kept, a change or removal is `409`).
Caps: 1 MiB a file, 500 files, 4 MiB in all. A migration that fails on a user's file fails that open
and cannot be replaced: ship a new, higher-numbered file. `ops delete-migration` removes the last stored file when no database ran it.

Migrations of a cloud postgres database reach the service through the same route. With `AGENTAGE_DATA_URL`
and `AGENTAGE_DATA_MIGRATE_KEY_FILE` set, the migrate job posts the files of `migrations/postgres/<name>/` of
each own postgres database. The service runs each file at once, as the owner role, and puts the owned-table
rule on each new table. A file that fails rolls back its transaction, the files before it stay applied, and
the job stops there. The postgres databases go before the SQLite ones: a refusal there leaves nothing stored.
The per-part api image of `build` carries `migrations/` for a package whose store migrates. The api, mcp and
worker part images also carry it for a package that declares a database: under `up` the part opens its local
database and runs the files (before this fix a package with databases and no store had no file there). The one container image carries `migrations/`
for a package whose store migrates or that declares a database (before this fix only the first, so a package
with databases and no store had no file to post).

A setting value that is exactly `{core}` becomes `AGENTAGE_CORE_URL`; a value that starts with `{core}/` becomes that address plus the rest of the path (a trailing slash of the address is dropped). Nothing else is a placeholder.

The value is resolved once, where `AGENTAGE_SETTINGS` is read, before the value is checked against its declared type. With `AGENTAGE_CORE_URL` unset or empty the start stops with `setting <key>: {core} needs AGENTAGE_CORE_URL, which is not set`. Only declared settings are resolved.

`{core}` needs the app host to know its core address (`AGENTAGE_CORE_URL`, passed on to a child of the daemon and to the parts of `up` when the tool has it); the installation rows of cloud app hosts are the intended use. The installation key `core` is optional and not read.

The one container (`build --container`) sets `AGENTAGE_HOST_BIND=all`, `PORT=8080` and
`AGENTAGE_DRAIN_MS=8000`. With a postgres or git store, or a git database, it also sets
`AGENTAGE_DATA_DIR=/data/store` on the volume `/data`; a git store or a git database also installs
`git` and `git-daemon` (`ctx.dataDir`, [parts.md](parts.md#data-folder)). An own worker
(`parts.worker.own`) installs `git` and makes `/work`, owned by `node`. So an estate can run
`{id}-worker` from the same image with `AGENTAGE_PARTS=worker` and its work folder at `/work`
(`AGENTAGE_WORK_DIR=/work`). The per-part worker image (`dist/runtime/main.js worker`) gets the same lines.
The service of the other parts then sets `AGENTAGE_PARTS` to them (for example `api,mcp`), or it runs the
jobs too. Take the names from the parts of the record: a name the package lacks refuses the start. The
worker service keeps the token values (`AGENTAGE_ISSUER`, `AGENTAGE_AUDIENCE`, `AGENTAGE_ORIGIN`): the
image binds every address, and `ctx.runAs` needs the issuer. So it needs the token values,
or `-e AGENTAGE_HOST_AUTH=off` for a local run. A worker that serves agents
also needs `AGENTAGE_MAIN_URL`, and the main service that forwards to it needs `AGENTAGE_WORKER_URL`
([tool.md](tool.md#serve-the-own-agents)). The build arguments `COMMIT_SHA` and `BUILD_TIME`
become environment variables of the image.
`/health` answers on loopback only: use `docker exec` or the `HEALTHCHECK` state. The check runs
every 10 seconds and passes on 200 or 503, after a start period of 15 seconds.

```bash
docker run -p 8080:8080 -e AGENTAGE_HOST_AUTH=off -v probe-data:/data ghcr.io/agentage/probe:0.7.0
```

- Any `AGENTAGE_HOST_BIND` other than `all` binds loopback with no token check. With
  `--network host` that is the loopback of the machine.
- The drain ends within 8 s, under the 10 s of `docker stop`. A longer drain needs both a higher
  `AGENTAGE_DRAIN_MS` and `docker run --stop-timeout <s>`.
- `--read-only` works: only `/data` is written, and `/tmp` needs no tmpfs.

With a token check, the part reads the issuer's revoked list
(`/.well-known/agentage-revoked`) at start and every 30 s, so a revoke holds within 60 s. A token
with a `jti` gets 503 `UNAVAILABLE` (with `Retry-After`) until the first read, and a revoked one gets 401. When the last good read is over 5 minutes old, the list is stale: a call that needs `write` or
`admin` gets 503 `UNAVAILABLE`, and a read still uses the stale list. A token without the scope
gets 403 first. `/health` says `degraded` while the list is stale.

With a token check, the api part also serves the kit route `GET /api/{id}/caller` (`ctx.route`
refuses the path). It needs `{id}:read`, and `write` or `admin` pass too. It answers
`{ success: true, data: { sub, scopes } }` with `Cache-Control: no-store`. `scopes` holds only the
`{id}:{verb}` scopes the token names. No token is 401, a token without the scope is 403. It is not
in `openapi.json` or the discovery document, like `/health`. A part with no token check has no such route.

On loopback there is no token check. SIGTERM cancels the live agent runs, drains the open requests, waits for a job run still
going (3 s at most), closes the store and exits 0. `ctx.exit()` does the same. The host brings `@electric-sql/pglite`; the package does not
need it.

### Estate stores in the host

With `AGENTAGE_STORE_URL_FILE` set, the host (the one container, `serveHost`, `hostExtension(dir, {
storeUrlFile })`) opens the store of the estate:

| Store kind   | The file holds                    | The host                                                                                                                                                                  |
| ------------ | --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `postgres`   | `postgres://user:pw@host:5432/db` | a `pg` pool as `ctx.store`; it never migrates: `checks["store:migrations"]` is `unavailable` until the migrate job ran                                                    |
| `clickhouse` | `http://user:pw@host:8123/db`     | a client over the HTTP interface as `ctx.store`; `clickhouseOf(ctx)` gives `query`, `command`, `insert`, `ping`                                                           |
| `git`        | `http://root:pw@host:8080/root/`  | the repos stay in `AGENTAGE_DATA_DIR` (`ctx.store.gitRoot`); `ctx.store.git.remote` (no credential) is the push remote, the credential is a header in `ctx.store.git.env` |

- Unset: a postgres store is PGlite in `AGENTAGE_DATA_DIR`, as before. The daemon does not pass the
  variable to its children.
- A missing or empty file, or a URL of the wrong scheme, stops the start. The error names the
  variable and the file, never the URL.
- A store that is down does not stop the start: the host waits `AGENTAGE_STORE_OPEN_MS`, then
  serves, and `/health` is 503 until the store answers.
- A part image (`dist/runtime/main.js <part>`) listens at once and is 503 until the store answers.
  Its `checks["store:migrations"]` is there only when the part has `migrations/`, and pending
  migrations are `degraded` (200): an app host with no migrate job keeps serving.
- `/health` keeps `checks.store` and adds `checks["store:postgres"]`, `checks["store:clickhouse"]` or `checks["store:git"]`
  (one probe answers both), so a reader sees which store answered. A PGlite store has
  `checks.store` only.
- A package with another store kind (or none) logs a warn and ignores the file.

#### The migrate job (contract for the estate)

The same image runs the migrations as a one-shot job, before the service update:

|         |                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Command | `node node_modules/@agentage/extension/dist/host/main.js migrate` (the image's `WORKDIR` is the package)                                                                                                                                                                                                                                                                                                                                                             |
| Env     | `AGENTAGE_STORE_URL_FILE` (the service's own file); `AGENTAGE_EXTENSION_DIR` only when the package is elsewhere. For a cloud SQLite or postgres database: `AGENTAGE_DATA_URL` and `AGENTAGE_DATA_MIGRATE_KEY_FILE` (the migrate key file of the service), together, with or without the store file                                                                                                                                                                   |
| Exit 0  | the kit and package migrations, then the seeds once, are applied; stdout is one JSON line `{"migrations":n,"applied":n,"seeds":n,"seedsBefore":n}`. A package with no postgres store exits 0 with nothing to do. With the data names, the line also holds `postgres` and `sqlite`, the names of the databases whose files the data service ran or keeps: `{"postgres":[],"sqlite":["lite"]}` when the job has no store to migrate (a package with no postgres store) |
| Exit 1  | no variable, a bad file, a store that cannot be reached, or a failing migration (named in the JSON log on stderr); a package with a postgres store and no `AGENTAGE_STORE_URL_FILE`, with the data names or without; one data name alone, or a data service that refuses the files (a changed file is `409`). The URL and the keys are never printed                                                                                                                 |
| Limits  | 10 s to connect, 5 min a statement; a postgres set: 60 s and 5 min for each file, in one post; no retry inside the job                                                                                                                                                                                                                                                                                                                                               |
| Run     | a Swarm `replicated-job` with one replica, then the service update; a rerun applies nothing new                                                                                                                                                                                                                                                                                                                                                                      |

The serving container does not migrate: until the job ran, `checks["store:migrations"]` is
`unavailable` (503) and a warn line names the pending files. Once the ledger holds every file of
the image, the check stays `ok`. The local daemon is not changed: its PGlite store migrates when it
opens.

```bash
docker run --rm -e AGENTAGE_STORE_URL_FILE=/run/secrets/store-url \
  -v ./store-url:/run/secrets/store-url:ro ghcr.io/agentage/probe:0.8.0 \
  node node_modules/@agentage/extension/dist/host/main.js migrate
```

#### A clickhouse store

```ts
import { clickhouseOf, type ApiCreate } from '@agentage/extension';

export const create: ApiCreate = (ctx) => {
  const ch = clickhouseOf(ctx);
  return async (req, res) => {
    const { rows } = await ch.query('SELECT count() AS n FROM events WHERE kind = {kind:String}', {
      kind: String(req.query.kind),
    });
    res.json(rows);
  };
};
```

A store that cannot be reached, a server timeout (`159`), too many queries (`202`), a proxy
502-504 with no ClickHouse code and a socket closed mid-answer are `UNAVAILABLE` (503). Any other
ClickHouse error keeps its own code on `err.code` (`60` no table, `243` no space). Pass `insert_deduplication_token` in `settings` so a
retried batch is a no-op. A `Date` parameter goes as epoch seconds; one with milliseconds needs a `DateTime64(3)`
parameter. A read waits for the whole answer (`wait_end_of_query`), so a late error is an error,
not a row.

The local daemon (`createDaemon`) has its own page: [daemon.md](daemon.md).
