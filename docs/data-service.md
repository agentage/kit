# The data service

The data service holds the databases of the users of one app host. An extension never calls it by hand: `ctx.db()` of the kit is its client. It serves `sqlite`, `postgres` and `git` databases over HTTP inside the network of the host, and it is not reachable from the internet.

The file `data.json` lists the services that may call it, and the databases of each one. A database that is not in the file is `UNDECLARED`.

## Routes

| Route                    | Key     | Token                                                 | Does                                                           |
| ------------------------ | ------- | ----------------------------------------------------- | -------------------------------------------------------------- |
| `GET /health`            | none    | none                                                  | the state of the service, with its version                     |
| `POST /v1/db/:name/sql`  | service | read for `all` and `get`, write for `run` and `batch` | one SQL call on a `sqlite` or `postgres` database              |
| `POST /v1/migrate/:name` | migrate | none                                                  | takes the migration files of a `sqlite` or `postgres` database |
| `/v1/git/...`            | service | read for a fetch, write for a push                    | git over HTTP: see [Git](#git)                                 |

### Headers

| Header                    | Holds                                                                                             |
| ------------------------- | ------------------------------------------------------------------------------------------------- |
| `x-agentage-service`      | the key of the calling service. The service key and the migrate key are two different keys.       |
| `authorization`           | `Bearer aga_<exchange token>` of the user, with a life of 5 minutes or less. See [Doors](#doors). |
| `x-agentage-admin-reason` | the admin door: why, 1 to 200 printable characters                                                |
| `x-agentage-admin-user`   | the admin door: the id of the one other user                                                      |
| `agcid`                   | the request id for the logs. The service makes one when it is absent.                             |

### The SQL call

```json
{ "op": "all", "sql": "SELECT id, text FROM notes WHERE id > ?", "params": [10] }
```

| Key      | Type                           | Meaning                                                                                                                    |
| -------- | ------------------------------ | -------------------------------------------------------------------------------------------------------------------------- |
| `op`     | `all`, `get`, `run` or `batch` | required. All rows, the first row, a change, or many changes in one transaction.                                           |
| `sql`    | string                         | one statement, for every `op` but `batch`                                                                                  |
| `params` | list, or object by name        | the values, 999 at most. `sqlite` takes `?` with a list or `:name` with an object; `postgres` takes `$1` with a list only. |
| `steps`  | list of `{ sql, params }`      | the statements of a `batch`, 10,000 at most                                                                                |

The answer is `{ "success": true, "data": ... }`:

| `op`    | `data` on `sqlite`             | `data` on `postgres`         |
| ------- | ------------------------------ | ---------------------------- |
| `all`   | the list of rows               | the list of rows             |
| `get`   | the first row, or `null`       | the first row, or `null`     |
| `run`   | `{ changes, lastInsertRowid }` | `{ changes }`                |
| `batch` | `null`                         | `{ results: [{ changes }] }` |

A request body has 8 MiB at most. A reply has 10,000 rows and 16 MiB at most. One value has 16 MiB at most. [Values](#values) shows how a value looks in JSON.

On `postgres` a call runs as the app login of its service, bound to the `sub` of the user token. A read token opens `BEGIN READ ONLY`. A service with two postgres databases, a `global` one or a used `<owner>.<name>` one is `UNDECLARED`.

### The migrate call

```json
{ "files": [{ "name": "001-notes.sql", "sql": "CREATE TABLE notes (id INTEGER PRIMARY KEY)" }] }
```

- The body is the whole set of files of the database, in ascending order of their names. A name is `NNN-name.sql`.
- It has 500 files at most, 1 MiB for a file and 8 MiB in all. The files of a `sqlite` set have 4 MiB together at most.
- `sqlite`: the service runs the set on an empty file, then stores it. Each database of a user runs the new files at its next open. The answer is `{ stored, unchanged, version }`: two lists of names and the count of files.
- `postgres`: the service runs the new files at once, one transaction each. The answer is `{ applied, version }`: a list of names and the name of the last file, or `null`.
- A stored file is final. The same name with other content is a refusal.

### Errors

An error is `{ "success": false, "error": { "code", "message" } }`. A 429 and a 503 carry `Retry-After`.

| Status | `code`                                                    | Cause                                                                                                                   |
| ------ | --------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| 400    | `VALIDATION_ERROR`                                        | the body is not a SQL call, a step or a migration set                                                                   |
| 400    | `BAD_SQL`                                                 | a syntax error, no such table, a constraint, or names as parameters on `postgres`                                       |
| 400    | `NO_TRANSACTION`                                          | `BEGIN`, `COMMIT` and the like: `batch` is the one transaction                                                          |
| 400    | `BAD_NAME`                                                | the name of the database, a repo or a migration file                                                                    |
| 400    | `BAD_MIGRATION`                                           | a `sqlite` file that fails on an empty database                                                                         |
| 401    | `UNAUTHORIZED`, `TOKEN_ENDED`                             | no key, a wrong key, no token or a bad token; a token that ended                                                        |
| 403    | `FORBIDDEN`                                               | the token is for another extension or a lower verb; a bad door header                                                   |
| 403    | `NOT_ALLOWED`, `READ_ONLY`                                | a statement that the service refuses; a change with a read token                                                        |
| 404    | `UNDECLARED`                                              | `data.json` has no such database for the service, or the service does not serve it                                      |
| 404    | `NO_REPO`                                                 | a fetch before the first push                                                                                           |
| 409    | `MIGRATION_CHANGED` on `sqlite`, `CONFLICT` on `postgres` | a stored migration file with other content, or a new file that sorts before a stored one                                |
| 411    | `VALIDATION_ERROR`                                        | a body with no `Content-Length`                                                                                         |
| 413    | `TOO_LARGE`                                               | a body, a value, a list of parameters or a reply over its limit                                                         |
| 413    | `QUOTA`                                                   | the database is over its size                                                                                           |
| 429    | `BUSY`                                                    | 32 calls of the service are open, 2 migrate calls (1 on `postgres`), the body budget is full, or the database is locked |
| 503    | `UNAVAILABLE`                                             | the service cannot answer now, or a call took too long                                                                  |

## Settings

The service reads its settings from the environment. A setting with a bad value stops the start, and the log names each problem.

Three settings have no default:

| Setting              | Holds                                                                                   |
| -------------------- | --------------------------------------------------------------------------------------- |
| `AGENTAGE_DATA_FILE` | the path of `data.json`, the list of the services and the databases                     |
| `AGENTAGE_ISSUER`    | the `https` origin that signs the user tokens: a URL with no path and no trailing slash |
| `AGENTAGE_AUDIENCE`  | the `aud` claim that a user token must have                                             |

The image sets `NODE_ENV`, `PORT`, `VERSION`, `COMMIT_SHA` and `BUILD_TIME`. The version, the commit and the time of the build come from the build arguments of the image. `/health` reports the version and the build.

| Setting                           | Default                  | Holds                                                                |
| --------------------------------- | ------------------------ | -------------------------------------------------------------------- |
| `AGENTAGE_DATA_DIR`               | `/data`                  | the root of the folders of the users, `_global` and `_migrations`    |
| `AGENTAGE_DATA_KEYS_DIR`          | `/run/secrets/callers`   | one file by service: the key of the serving process of the extension |
| `AGENTAGE_DATA_MIGRATE_KEYS_DIR`  | `/run/secrets/migrate`   | one file by service: the key of the migrate job of the extension     |
| `AGENTAGE_DATA_SQLITE_PROCESSES`  | `4`                      | the SQLite processes beside the service, from 1 to 256               |
| `AGENTAGE_DATA_SQLITE_MEMORY_MB`  | the most that fits 1 GiB | the kernel data limit of each SQLite process, from 128 to 4096       |
| `AGENTAGE_DATA_SQLITE_HEAP_MB`    | `64`                     | the heap of each SQLite process, from 1 to 4096                      |
| `AGENTAGE_DATA_SQLITE_FILE_BYTES` | `1073741824`             | the largest SQLite file, up to `2 ** 40`                             |
| `AGENTAGE_DATA_BODY_BUDGET_MB`    | `16`                     | the request bytes in flight at the parent, from 1 to 1024            |
| `AGENTAGE_DATA_BODY_TIMEOUT_MS`   | `30000`                  | the time a request body may take to arrive, up to 600000             |
| `AGENTAGE_DATA_MAX_CONNECTIONS`   | `512`                    | the connections at once, up to 100000                                |

A key file holds 32 to 256 hex digits. A missing key, a short key or a repeated key stops the start. The memory rule of the SQLite processes is `processes * limit + 192 <= 1024` MB. The default limit is `min(208, floor((1024 - 128 - 64) / processes))` MB.

`AGENTAGE_DATA_TEST_NO_CAP=1` turns the limit off for a test: do not set it in an image of the estate. The settings of the logins are in Logins, and the limits of git are in Git.

## Values

| Postgres type                                                                           | In a reply                                                    | As a parameter                   |
| --------------------------------------------------------------------------------------- | ------------------------------------------------------------- | -------------------------------- |
| `null`                                                                                  | `null`                                                        | `null`                           |
| `bool`                                                                                  | `true` or `false`                                             | the text `'true'` or `'false'`   |
| `int2`, `int4`, `oid`                                                                   | number                                                        | number                           |
| `int8`                                                                                  | number; `{ "$bigint": "..." }` outside the safe integer range | number or `{ "$bigint": "..." }` |
| `float4`, `float8`                                                                      | number; `NaN` and `Infinity` as text                          | number                           |
| `bytea`                                                                                 | `{ "$bytes": "<base64>" }`                                    | `{ "$bytes": "<base64>" }`       |
| `text`, `varchar`, `uuid`                                                               | text                                                          | text                             |
| any other type (`numeric`, `json`, `jsonb`, dates and times, `interval`, arrays, enums) | its postgres text form                                        | its text form, cast in SQL       |

A sqlite integer follows the `int8` row: a number inside the safe integer range, a `bigint` (the `$bigint` tag on the wire) outside it. An author who stringifies a row needs the `bigint` case.

`json` and `jsonb` come back as text, as on sqlite: `JSON.parse` the column. Every connection sets `TimeZone=UTC`, `DateStyle=ISO,YMD` and `IntervalStyle=iso_8601`, so `timestamptz` reads `2026-12-05 08:00:00+00` and `interval` reads `P1D`.

## Logins

| Setting                     | Default        | Holds                                                                                                                                                                                           |
| --------------------------- | -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AGENTAGE_DATA_SECRETS_DIR` | `/run/secrets` | `owner/<service>`: the owner URL of the service's database; `app/<service>`: the app login password; `guard`: the `agentage_guard` password; `admin/<service>`: the password of the admin login |
| `AGENTAGE_DATA_PG_MIGRATE`  | `on`           | `on` turns on `POST /v1/migrate/:name` for postgres databases; `off` refuses it                                                                                                                 |

The app URL is the owner URL with the login `<owner>__a`; the control URL is the owner URL with `agentage_guard`. Both are read at the first call of a service, again every 5 minutes (5 seconds after a missing file), and again after a rejected password. A missing file is `UNAVAILABLE` for that service only.

Five user calls of one database run at a time; the sixth is `BUSY`. Two admin calls run beside them. `/health` is `degraded` while a control connection is lost, and after a failed guard install or catalog check.

The catalog check also refuses a login that is not a plain role. Such a login is superuser, bypasses RLS, can create roles or databases, replicates, or is a member of another role. A grant on a sequence to a login must be `USAGE` only.

## Git

A database whose cloud type in `data.json` is `git` is a folder of bare repos for each user: `<dataDir>/<user>/<ext>/git/<name>/`. The user comes from the `sub` of the user token, or from the header of the admin door. The extension comes from the service key and the name from `data.json`, so no part of the URL names a user. A `global` git database and a used `<owner>.<name>` one are `UNDECLARED`.

| Route                                                           | Token         | Answer                                                     |
| --------------------------------------------------------------- | ------------- | ---------------------------------------------------------- |
| `GET /v1/git/:name/repo.git/info/refs?service=git-upload-pack`  | read or write | the ref advertisement; `404 NO_REPO` before the first push |
| `GET /v1/git/:name/repo.git/info/refs?service=git-receive-pack` | write         | the ref advertisement; the repo is made here at first use  |
| `POST /v1/git/:name/repo.git/git-upload-pack`                   | read or write | the fetch answer, streamed                                 |
| `POST /v1/git/:name/repo.git/git-receive-pack`                  | write         | the push answer, streamed                                  |
| `GET /v1/git/:name`                                             | read          | the named repos of the caller that hold a ref              |
| `DELETE /v1/git/:name/:repo`                                    | write         | the named repo goes, with its folder; `204`                |

The four git routes above serve `repo.git`, in the folder of the database. Each of the four git routes has a second form for a named repo of the same database: `/v1/git/:name/:repo/repo.git/...`. That repo is at `<dataDir>/<user>/<ext>/git/<name>/<repo>/repo.git`. One named repo is one set of data of the user, as one vault.

A repo name is a plain folder name: a letter or digit first, then letters, digits, `_` or `-`, 64 at most. Any other name is `BAD_NAME`, and no record is written.

`GET /v1/git/<name>` answers `{ success: true, data: [names] }`: the named repos of the caller that hold a ref, sorted. It reads the folders of the repos and starts no git. A repo that a refused push left empty has no ref, so the list does not name it.

`DELETE /v1/git/<name>/<repo>` removes one named repo with its folder and answers `204`, also when the repo is not there. A drop is `BUSY` while a push of that database runs. The repo of the database itself is never listed, and it cannot be dropped there: `delete-user` removes a user.

The service key and the user token are the same two headers as on the SQL route. The admin door (Doors) takes both services, the list and the drop. Only smart HTTP is served: any other path or `service` is refused. Protocol v2 is used for a fetch only when the `Git-Protocol` header is exactly `version=2`.

Each request starts one `git upload-pack --stateless-rpc` or `git receive-pack --stateless-rpc` with a fixed argument list and no shell input. The environment is built from nothing: no system or user config, and an empty `HOME`. Each process has a kernel data limit (`ulimit -d`).

The service writes the repo config, and it gives every setting again on each start. So no hook runs and no alternates are used. Objects are checked (`fsckObjects`), and a push that is not a fast-forward is refused. A fetch gets only objects that a ref reaches.

A database with `force: true` in `data.json` admits a push that is not a fast-forward. It must be the one command of the push, to `refs/heads/main` of the repo of the database. Any other ref and any named repo keep the refusal.

The service writes one audit record for each such update that it accepts: the user, the database, the repo, the ref and the two commit ids. A client that passes a lease, `--force-with-lease=<ref>:<value>`, stops before the push when the head moved.

The service cannot tell a push with `-f` from a lease, because git sends the current head as the old value with both. So the lease is a rule of the client, not of the service.

Such a database collects what a replaced state leaves behind. Before each push, the service packs the objects that a ref reaches into one new pack. It removes the other objects when they are older than ten minutes. The new pack gets the time of the sweep.

So a replaced state keeps its objects for ten minutes, twice the time of one git process. A fetch that started before the replacement still finds them. When the room is under the push limit, the service removes all the other objects, so that the push fits.

| Limit                     | Value                                                                                       | Setting                        |
| ------------------------- | ------------------------------------------------------------------------------------------- | ------------------------------ |
| git processes at once     | 4; with more than one extension, one holds 3 at most                                        | `AGENTAGE_DATA_GIT_PROCESSES`  |
| kernel data limit of each | 64 MiB                                                                                      | `AGENTAGE_DATA_GIT_MEMORY_MB`  |
| repos                     | 1000 named repos in one database; a push that makes one more is `TOO_LARGE`                 | -                              |
| repo size                 | 1 GiB in all the repos of one database; a push gets the room left as `receive.maxInputSize` | `AGENTAGE_DATA_GIT_REPO_BYTES` |
| push                      | 100 MiB                                                                                     | `AGENTAGE_DATA_GIT_PUSH_BYTES` |
| fetch request             | 8 MiB after gzip                                                                            | -                              |
| refs                      | `refs/heads/*` and `refs/conflicts/*`, 200 characters, 1000 in a repo                       | -                              |
| time                      | 5 minutes for each git process; the body must arrive in the server request time             | -                              |

A full process cap, or a second push to a database while one runs (also into another repo of it), is `BUSY` (429). A database over its size is `QUOTA`. When `git --version` fails at start, the git type is `UNAVAILABLE`; SQLite and postgres still serve. The worst memory of git is processes x 2 (git and its pack child) x the data limit: 512 MiB with the defaults.

## Doors

User data belongs to the user. A call opens it through one of three doors; only the admin door crosses from one user to another, and each crossing leaves a record. The admin door is open for `sqlite`, `postgres` and `git`. The system door is open for a global `sqlite` database of a service with the system grant only. A call with no token is 401 on any other database.

On `postgres` an admin call runs as the admin login of the service. That login passes both policies, so the call reaches every row of the extension's tables. The record names the user of the header. The service does not check that user against the rows that the SQL touches. So the SQL of the extension must name the user.

The door is on only where the estate mounts `admin/<service>`: without it, the call is `UNAVAILABLE`.

On `git` an admin call serves the repo of the named user, to fetch and to push. Each HTTP request of git writes its own record, before the service opens the repo. The `op` is the git service and the `route` is the request line, so a clone or a push leaves two records or more. A refused record leaves the folder of the user untouched.

| Door   | Proof                                                                                                                                                                             | Reaches                                                                                                            |
| ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| user   | service key and `Bearer aga_<xt token>` with scope `<ext>:read` or `<ext>:write`                                                                                                  | `<dataDir>/<sub>/<ext>/...` of the token's `sub`; a `global` database is `UNDECLARED`                              |
| system | service key, `system: true` for the service in `data.json`, and no `authorization` header                                                                                         | `<dataDir>/_global/<ext>/sqlite/<name>/db.sqlite` of a `global` database only; any other call with no token is 401 |
| admin  | service key, an `xt_` token with scope `<ext>:admin` (only auth mints it), `x-agentage-admin-reason` (1 to 200 printable characters), `x-agentage-admin-user` (one other user id) | `<dataDir>/<user>/<ext>/...` of the named user, after the audit record                                             |

`x-agentage-for-user` is always 403: a call with no user token never names a user. A service with no system grant and no token gets 401, as before. The admin user header follows the `sub` rule (`^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$`), so `_global`, `..`, a path, an empty value, two values and the caller's own id are 403.

The migrate route also takes a `global` sqlite database, so global data has a schema.

### Audit record

Before the data service opens any folder or file of the target user, it writes one audit row. The row goes to the table `audit` of the postgres database `agentage_audit`, one for the estate. If the write fails, the call is 503 with a message that starts `NO_AUDIT` and nothing is opened (fail closed).

The row holds `at`, `apphost`, `extension`, `database`, `type`, `admin_sub`, `jti`, `reason`, `target_user`, `op`, `route` and `agcid`; never SQL text, parameters or rows.

One more record, `op` `force`, is written after a forced update of a git database (`force: true`, above). It is not fail closed: a failed write is logged and the push stays. The user door leaves `admin_sub` and `jti` empty, and the admin door fills them. The `route` is `repo.git <ref> <old id> <new id>`.

One log line `data.admin` carries the same fields without the reason.

The writer URL (login `agentage_audit_writer`) is the file `audit` in `AGENTAGE_DATA_SECRETS_DIR`, read at each write. The estate makes the table (`AUDIT_TABLE_SQL` in `src/audit.ts`) and grants the writer `INSERT` only. No extension login and no route of the data service names that database. So an extension cannot read, change or remove a row.

## Operator commands

`docker exec <container> ops <command>` exports, copies and deletes the data of users. [data-operator.md](data-operator.md) lists the commands.
