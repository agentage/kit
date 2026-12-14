# @agentage/extension in detail

The short form is the [package README](../packages/extension/README.md).

## Subpaths

The agentage extension kit. Each server and cli part (pages, api, mcp, worker, cli) exports only
`create(ctx)` (the ui part is a `widgets` map, the app part one React root component); the kit owns the server, port, `/health`, the discovery document, the `agcid`
correlation id, the response envelope, the store pool, the scheduler and argument parsing.
`@agentage/extension/tool` is the tool behind `agentage extension check | build | up --docker | down | token`.
`@agentage/extension/host` is the host and the daemon, `@agentage/extension/contracts` the wire
schemas. The host document has the optional key `program { version, commit }`: a cloud
app host fills it with its program; the daemon leaves it out.
The route `GET /api/{id}/caller` (the caller's own token facts) exists.
The kit runs each api route (also the routes of a router the api part returns), mcp tool, mcp
instructions function and the files owner check and files handler with the verified caller in a
request scope: `currentCaller()` (internal) reads it, `runAsCaller()` sets it.
A worker, a request with no token and startup code have no caller.
The app kit fills the shell with four regions (`lead`, `side`, `nav`, `bottom`), `Popup`, `PanelTab`
and eight port calls (`docs/build-an-extension.md`, "Fill the shell").
`@agentage/extension/logs` is the event line (`EventSchema`, `parseLine`, `createLogger`,
`createEventsClient`, `KINDS`, `LEVELS`, `USER_TYPES`), built into the kit's own tarball.
`@agentage/extension/core` is the one client of the core's services (see "The core client").
`@agentage/extension/app` is the app part: `useAppShell()` (route, regions, notices, state) and
`useAppHost()` (`user`, `scopes`, `api`, `extension { id, version }` and
`host { kind, url }`, kind `local`, `cloud` or `hybrid`; also `platform`, `layout`, `signIn()`, `signOut()`).

The app calls its own api with `useAppHost().api<T>(path, init?: RequestInit)`. The path is
relative to `/api/{id}`, and the call answers the `data` of the envelope. A failed call throws.

```tsx
const { api } = useAppHost();
const saved = await api<{ msg: string }>('/notes/1', {
  method: 'PUT',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ msg: 'hello' }),
});
```

## GitHub App helper

`createGithubApp({ appId, privateKey, fetch?, baseUrl?, now? })` lets a part act as a GitHub App. The caller passes the values: the helper reads no `process.env`. It uses the global `fetch`, so the proxy of a worker applies.

- `appJwt()` returns an RS256 JWT. It is issued 60 seconds in the past and lives 9 minutes.
- `installationToken(id)` returns an installation token. The helper keeps it in memory until 60 seconds before `expires_at`. Each installation has at most one mint request in flight. A 401 answer drops the cached token.
- `request(id | 'app', method, path, { body?, query?, headers? })` sends a JSON request with the right `authorization`, `accept` and `x-github-api-version` headers. `'app'` uses the JWT.
- An answer that is not 2xx throws `GithubApiError` with `status` and `githubMessage`. A token or a key is never in an error.

```ts
const app = createGithubApp({ appId, privateKey });
const pulls = await app.request<Pull[]>(installationId, 'GET', '/repos/o/r/pulls', {
  query: { state: 'open' },
});
```

## The core client

`createCoreClient({ url, timeoutMs, token })` calls the core: `market.latest(id)`, `market.list()`,
`market.down()`, `logs.send(rows)` and `logs.down()`. It never throws. Each method call ends
before `timeoutMs` (default 2000 ms): the address and all requests of the call share one deadline.

- Each call answers `{ data, down }`. When the core is silent, `data` is the empty answer: `null`
  or an empty listing. `down` then has a `code`, a `message` and a `detail`.
- `data: null, down: null` from `market.latest` means the market itself refused the id: a 404
  with its error envelope, `no listed extension <id>` or `<id> has no release yet`. Any other
  404, such as a route miss of the app host or a proxy page, is `failed`.
- `market.down()` and `logs.down()` keep the first reason of that service.
- The address: `url` (an origin, or a function that resolves one), else `AGENTAGE_CORE_URL` of
  `env`. A missing or empty address is no error: each call answers `down.code` `no_core`.
- `logs.send` drops a failed send with one warning, until a send goes through again. It needs
  `token`, sent over https or to this machine only (`localhost`, `*.localhost`, `127.x`, `::1`).
- `./core` is for Node: `logs.send` uses the Node events client. The market reads import nothing, so a
  browser entry for them is a small split later.

| `down.code`   | `message`                 | When                                                              |
| ------------- | ------------------------- | ----------------------------------------------------------------- |
| `no_core`     | `<service> not reachable` | no address, not a URL, or the `url` function threw (`cause`)      |
| `unreachable` | `<service> not reachable` | no connection                                                     |
| `timeout`     | `<service> not reachable` | no answer before the deadline, a stalled body                     |
| `failed`      | `<service> not reachable` | not 2xx, a 404 that is not the market's, a redirect, over 1 MB    |
| `not_json`    | `<service> not reachable` | a market body that is not JSON                                    |
| `refused`     | `market answer refused`   | a 2xx with no release or rows, or not an exact version of that id |
| `no_token`    | `logs needs a token`      | `logs.send` with no token                                         |

The rules for a caller:

- A caller that needs the market, such as an install or an update with no version, treats
  `down !== null` as an error and changes nothing. Only a list for a page shows the empty answer.
- A release loop reads `data: null` as "no release" only when `down` is null. It also skips a
  prerelease version and a `commit` of `null`, and keeps its own origin on https.
- Pass `timeoutMs` for the work: about 10 s for an install or a list in a terminal; a worker
  sets its own. The default suits a page or a start that must not wait.

### Call the core host as the caller

`coreAsCaller(req, { url, env, fetch, timeoutMs })` calls an api route of the core host with the
caller's own token. An extension of the admin host uses it to reach an `admin` route of a core extension.

- `req` is the route request: only its `authorization` header goes on. No cookie and no other header is sent.
- The origin is `url`, else `AGENTAGE_CORE_URL` of `env`, never a value of the request. With none, the call throws.
- The path must stay below `/api/<id>` after the URL parser resolves dot segments (`..`, also `%2e%2e`). A full URL, `//host`, a fragment or any other path throws before a request. The query is free.
- It returns the `Response` (default deadline 10 s) and never follows a redirect.

`agentage extension check [dir] --json` prints the conformance report (exit 1 when `conforms` is
false); `file` and `line` are there only when a problem has them. `warnings` is there only when a
rule warned: an `engines.agentage` of an older kit minor from the floor `0.12` up conforms with a
warning; below the floor or above the running kit it is a problem:

```json
{
  "id": "probe",
  "version": "0.4.0",
  "conforms": false,
  "rules": ["manifest", "entries", "surface", "stack", "store", "sealing"],
  "problems": [
    { "rule": "sealing", "file": "src/api/index.ts", "line": 7, "problem": "reads process.env" }
  ],
  "skipped": {}
}
```

Secrets: `agentage.secrets` lists names, never values. A plain name is mounted in every part
but ui; `{ "name": "github-app-key", "parts": ["worker"] }` only in the parts it names. Any
other part starts without it, and a read of `ctx.secrets.githubAppKey` there throws. A test
takes a part's view with `createTestContext({ extension: { part: 'worker' } })`.
The object form may leave out `parts` (every part but ui mounts it).

Sharing is declared in the manifest only, with no grants in the installation file:

- An owner marks a setting or a secret (object form) with `"share": "read"`.
- A setting key or secret name that starts with `shared.` is one value for every extension that
  declares it, such as `shared.userNickName`.
- `databases` maps a name (`^[a-z][a-z0-9-]*$`) to an object with these optional keys: `share`
  (`"read"` or `"write"`), `type`, `global` and `force`. `type` is the engine: `"sqlite"` (the
  default), `"postgres"` or `"git"`, or an object with both keys. The object is
  `{ "local": "sqlite", "cloud": "postgres" }`: one engine for each host kind. `global: true` marks
  data with no user, one database for all users; the default, `false`, means the data belongs to
  users. A global database takes `share: "read"` only: `agentage extension check` refuses
  `"write"` (`data-global-write`). `force: true` on a `git` database lets the cloud data service admit a push that is not a
  fast-forward, for `refs/heads/main` of the repo of the database only (the replace of a state snapshot). The manifest check refuses the key on any other database. The functions
  `databaseTypeOf(entry, host)`, `isGlobalDatabase(entry)` and `isForceDatabase(entry)` read these keys.
  The cli, a test and the daemon open `sqlite`, `postgres` and `git`.

```json
"databases": {
  "notes": {},
  "catalog": { "global": true, "share": "read" },
  "events": { "type": { "local": "sqlite", "cloud": "postgres" } }
}
```

- `uses` lists what the extension reads from others: `settings` and `secrets` as `<owner>.<key>`,
  `databases` as `<owner>.<name>` with an optional `:write`. The owner is an extension id. An
  entry may not name the extension itself, repeat, or start with `shared.`.
- `system` is optional in `agentage`, `false` by default. `true` says that the extension works for
  its users with no caller present, for example in a worker or a webhook: it reads and writes its
  `global` data only. The object form asks for a grant for the parts with no user request:
  `"system": { "scopes": ["notes:read", "notes:write"], "parts": ["worker"] }`. Each scope is
  `<extension id>:read` or `<extension id>:write`; in this version the id is the extension's own id,
  `admin` is refused, there is at least one scope, and none repeats. `parts` defaults to
  `["worker"]` and names parts the manifest has; `api` and `mcp` answer a user, so they are refused.
  A granted part works for a user with `ctx.runAs` (below). `isSystemExtension(agentage)`
  is true for both forms; `systemGrantOf(agentage)` returns the object form.

- `parts.worker` also takes an object that asks for the worker as its own service:
  `{ "own": true, "work": { "sizeMb": 512 }, "egress": ["github.com"] }`. The manifest asks, the
  host config grants, and the estate enforces. `own: true` asks for an own service with its own
  limits and secrets. `work.sizeMb` (64 to 8192) asks for a fixed-size work folder. `egress` lists
  at most 16 unique host names the worker may reach through the egress proxy. A host name has no
  scheme, path, port, `*` or IP address, and is lower case. It has two labels or more, and its
  last label is not all digits (`localhost` and `example.123` are refused). `work` and `egress` need `own: true`:
  `agentage extension check` refuses them without it. `entry` stays valid in the object.
  `workerAskOf(agentage)` returns the ask, normalized (`egress` is `[]` when absent), or
  `undefined` without `own: true`. `build --push` writes it to the release record as
  `boundary.worker`. Discovery does not serve it.

- `hostData` is optional: store tables that name a user but hold host data (an audit row, a log),
  each with the reason (10 to 200 characters), for example
  `"hostData": { "events": "the log row names the caller; no user content" }`. Only the check
  rule `data-store-user` reads it. User data never goes to the store: it goes to a database of users.

`build --push` copies `databases`, `uses`, `system` (`true` or the object form) and `boundary` into the release record
(`agentage-extension.json`, `agentage-container.json`), so the estate can read what an extension
shares and uses. A record without these keys is still valid. Discovery does not serve them. `icon` and `color` (see `docs/parts.md`) go into the record and into discovery when declared.

In the manifest a key stays bare (`echo.prefix`). Everywhere else it is qualified as
`<owner>.<key>`, split on the first dot (`parseQualifiedKey`, `qualify`). The ids `shared` and
`config` are reserved. `databases` and a non-empty `uses` run on a local host only, except that
`databases` also run where the host env has `AGENTAGE_DATA_URL`: `localOnlyRefusal(pkg, env)`
returns a `LocalOnlyError` for the rest (`LOCAL_ONLY`).

`_extension-ci.yml` follows this rule: only an extension with `uses` skips the docker gate; one with
`databases` and no `uses` keeps it. `_extension-release.yml` has no such rule: it releases every folder
that `.github/release-hold` does not hold. `up --docker` starts no data service: it serves `ctx.db()` from
per-user folders (`docs/tool.md`, `up`), so the gate runs the boundary between users, and the data
service path is checked on the gate host. A caller that bumps its pin must add a
`min-executed` floor for each extension with databases and no `uses`, or its CI turns red.

### Read shared values

Every server part ctx and every command ctx has the same five members:

| Member                     | Reads                                                                                 |
| -------------------------- | ------------------------------------------------------------------------------------- |
| `ctx.settings`             | own bare keys over their defaults; a `shared.` key is never in it                     |
| `ctx.secrets`              | own secrets by their camelCase name, as before                                        |
| `ctx.setting('<o>.<key>')` | an own key (`probe.echo.prefix`), a declared `shared.` key, or a key listed in `uses` |
| `ctx.secret('<o>.<name>')` | the same three kinds of secret, by the manifest name (`probe.api-token`)              |
| `ctx.db('<name>')`         | an own database by its bare name, a used one as `<owner>.<name>`                      |

A read outside the manifest throws `SharedError` with the code `UNDECLARED`. Its message names the
missing entry, such as `add "memory.url" to agentage.uses.settings in package.json`. A declared
key the host gave no value for throws `NO_VALUE`: an empty string, `false` and `0` are values, and a
setting with a default always has one. A host with no database throws `UNAVAILABLE`.
`agentage-extension types` types each key; without `src/agentage-env.d.ts` any string key compiles.

A database is the SQLite file `<data>/<user>/<owner>/sqlite/<name>/db.sqlite` in WAL mode (a `global` database: `<data>/_global/<owner>/...`). On a machine `<user>` is the daemon's user, or `_local` when no one is signed in. The first open moves an old `<data>/<owner>/sqlite/<name>.db` there, with its `-wal` and `-shm` files, and never replaces a file that exists. Its migrations are
`migrations/sqlite/<name>/NNN-name.sql` in the owner package (the postgres store reads only the flat `migrations/NNN-name.sql` and skips the `sqlite` and `postgres` folders), each in its own write transaction.
`PRAGMA user_version` counts the applied files. Only an `own` handle migrates. A `read` handle is
read-only (no pragma, no temp table, view or trigger), and a `write` handle changes data but
never the schema. `run`, `all` and `get` refuse `BEGIN`, `COMMIT`, `END`, `ROLLBACK`, `SAVEPOINT`
and `RELEASE` with `NO_TRANSACTION` on every handle: `batch` is the one transaction. Every handle refuses `ATTACH`,
`DETACH`, `VACUUM INTO` and extension loading where Node has `setAuthorizer` (24.10 or later).
Without it a `write` handle throws `NO_AUTHORIZER`. The methods are `all`, `get`, `run` and
`batch` (one transaction), each async. In the cloud a database can also be `postgres` or `git`; a
`git` handle has `remote` (`url`, `headers()`, and for a named repo `repo(name)`, `repos()` and
`drop(name)`) in place of SQL, see [part-image.md](part-image.md#host-one-extension).

A database of the local type `postgres` is a folder `<data>/<user>/<owner>/postgres/<name>` on PGlite, on the cli, in a test and through the daemon. Its migrations are `migrations/postgres/<name>/NNN-name.sql`. In the cloud the migrate job posts the same folder to the data service ([part-image.md](part-image.md)). Each open runs the pending files, one transaction each, and keeps their hashes in `agentage.migrations`. Then every table of `public` is under the owned-table rule of the cloud. Each table has an `owner` column, and a call reads or writes only the rows of the current user. Parameters are `$1`, `$2`. `run` answers `{ changes, lastInsertRowid: 0 }`. Numbers and `bool` are values, bytea is bytes, and every other type is its postgres text, as with the data service. A call is one transaction of `SELECT`, `INSERT`, `UPDATE`, `DELETE` and `MERGE`, so DDL is `NOT_ALLOWED`. One process opens a folder at a time: a second process gets `BUSY` after `busyMs` (5 s). The host or the owner package must bring `@electric-sql/pglite`, or the open is `UNAVAILABLE`. An open database takes about 400 MiB of memory in its process.

A database of the local type `git` is a folder `<data>/<user>/<owner>/git/<name>`. `ctx.db()` makes that folder. Its handle has `git`: `cwd` is that folder, and `env` is the env to run git with. That env has no hook and no config of the host, and gives no prompt. The handle has no `remote`, and its SQL methods answer `NOT_ALLOWED`. The package runs git in the folder itself. A used git database is not served on a local host for now.

Every failure of `ctx.setting`, `ctx.secret` and `ctx.db` is a `SharedError` with one of these codes,
the same on the cli, through the daemon and through the data service. A SQLite error keeps
SQLite's own message and never holds a parameter value.

| Code             | Cause                                                                                                                                                                                                               |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `UNDECLARED`     | the key, secret or database is not in the manifest                                                                                                                                                                  |
| `NO_VALUE`       | declared, but the host gave no value                                                                                                                                                                                |
| `INVALID`        | a stored value does not fit its declaration, or `admin()` got a bad reason or user id; `runAs` with a bad user or run id                                                                                            |
| `UNAVAILABLE`    | the host serves no database, or the channel is closed; `runAs` with no or a bad actor key, or auth down                                                                                                             |
| `NO_AUTHORIZER`  | a `write` handle on a Node without `setAuthorizer`                                                                                                                                                                  |
| `BAD_NAME`       | a database owner or name that is not valid                                                                                                                                                                          |
| `BAD_SQL`        | a general SQL error (syntax, no such table or column, constraint), or a malformed call                                                                                                                              |
| `NOT_ALLOWED`    | the authorizer refused it: `ATTACH`, a schema change on a `write` handle, `PRAGMA`, temp objects; `runAs` inside a user request or another `runAs`, a git database or `admin()` in `runAs`, a call after `fn` ended |
| `READ_ONLY`      | a write on a `read` handle                                                                                                                                                                                          |
| `NO_TRANSACTION` | transaction control outside `batch`                                                                                                                                                                                 |
| `BUSY`           | the database is locked, or too many calls are open                                                                                                                                                                  |
| `TIMEOUT`        | the daemon or the data service did not answer in time                                                                                                                                                               |
| `TOO_LARGE`      | a call or a reply over the caps                                                                                                                                                                                     |
| `QUOTA`          | the database or the user folder is over its size                                                                                                                                                                    |
| `NO_CALLER`      | cloud and a local stack: a call with no user request in scope, on a database of users                                                                                                                               |
| `UNAUTHORIZED`   | cloud only: the data service refused the service key or the user token                                                                                                                                              |
| `FORBIDDEN`      | cloud only: the token has the wrong extension or verb, or admin() on a global database; on every host: `runAs` in a part the manifest grant does not name, or a verb outside `system.scopes`                        |
| `LOCAL_ADMIN`    | `admin()` on a host with no data service: the cli, a test, a child of the daemon                                                                                                                                    |
| `CONSENT_NEEDED` | `runAs`: the user gave no grant, revoked it, or the grant lacks the scope (auth refused the mint)                                                                                                                   |
| `RATE_LIMITED`   | `runAs`: auth asks to wait; `retryAfterS` on the error says how long                                                                                                                                                |

`ctx.db(name).admin(reason, { user })` is the same database through the admin door of the data service.
The request needs a token with the `admin` scope of the extension. The data service writes a record for
each call: which admin, for which user, and why. The reason has 1 to 200 printable ASCII characters. The
user is one other user, by its id. On `sqlite` the call opens the database of that user. On `postgres` the
call runs as the admin login of the extension. That login reaches every row, so the SQL must name the
user. On `git` the `remote` of the handle carries the door, so a clone or a push reaches the repo of
that user, and `repos()` and `drop()` list and remove its named repos, with a record for each request. A host with no data service throws `LOCAL_ADMIN`.

A `global` sqlite database of an extension with `system` (`true` or the object form) is one set of rows for
all users. In the cloud its calls go to the system door of the data service with the service key and no
bearer, from a worker and from a user request alike, and the migrate job posts its migrations too. On a
local stack (`up --docker`) it is the one `_global` file. It has no `admin()` (`FORBIDDEN` in the cloud).
In the cloud and on a local stack, any other `global` database is `UNDECLARED`, and a database of users with no caller is `NO_CALLER`. On a machine the daemon serves every global database.

### ctx.runAs

A part with no user request (a worker) works for one user who granted the extension:

```ts
const { granted } = await ctx.grantFor(sub); // asks auth, mints nothing
if (granted)
  await ctx.runAs(sub, { run: 'nightly-digest' }, async () => {
    const rows = await ctx.db('notes').all('SELECT id FROM notes'); // the rows of sub only
  });
// a refused mint rejects the ctx.db() call: CONSENT_NEEDED, RATE_LIMITED (retryAfterS), UNAVAILABLE
```

- Only a part in `system.parts` of the object form calls it (else `FORBIDDEN`); `system: true` has no
  grant. Inside a user request, or inside another `runAs`, it is `NOT_ALLOWED`.
- `sub` follows the user id rule; `run` is a stable id of the job (`[A-Za-z0-9][A-Za-z0-9._-]{0,63}`):
  auth admits 3 run ids for one user in 5 minutes, 30 tokens a minute for one user and 600 a
  minute for the extension; over a limit the call is `RATE_LIMITED`. Bad values are `INVALID`,
  before any call.
- In the cloud each SQL call carries a 300 s actor token of `sub` from auth (`/account/actor-token`
  with the actor key). `run` and `batch` need `<id>:write`, `all` and `get` take `read` (or a held
  `write`); a verb outside `system.scopes` is `FORBIDDEN` with no call to auth. The kit holds one
  token per user, verb and run, renews it when 120 s or less remain (no call from `fn` is needed),
  and concurrent calls share one mint. A refused mint leaves nothing held, so a revoke shows at the
  first call after the held token ends (5 minutes at most). Auth down is `UNAVAILABLE`, never "no grant".
- The token never reaches `fn`: no `ctx.auth`, no header, no log. A `git` database and `admin()` are
  `NOT_ALLOWED` inside `runAs` in this version. A `global` database works as outside.
- An actor token (claim `via: "actor"`) is valid only at the data service. The token check of an
  api or mcp part refuses it on every route that reads a token with 403 `ACTOR_TOKEN_REFUSED`, even
  with the right id and scope. A public route ignores every bearer, so it ignores this one too.
- A call after `fn` has ended (a timer left behind) is `NOT_ALLOWED`.
- `createTestContext()` runs `fn` and grants every user.

A host resolves the values with `resolveShared(own, owners, buckets)` from
`@agentage/extension/tool`. The buckets map an owner (an extension id or `shared`) to its values.
It checks each value against the declaring manifest and gives the qualified maps a ctx reads.
`openDatabase` opens one file for a process that may (the cli, never a sealed child).
