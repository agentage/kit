# Data service: postgres values and logins

`POST /v1/db/:name/sql` serves a database whose cloud type in `data.json` is `postgres` as the app login of its service, bound to the `sub` of the user token (spec section 8). A read token opens `BEGIN READ ONLY`. A service with two postgres databases, a `global` one or a used `<owner>.<name>` one is `UNDECLARED`. Parameters are positional (`$1`).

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

`json` and `jsonb` come back as text, as on sqlite: `JSON.parse` the column. Every connection sets `TimeZone=UTC`, `DateStyle=ISO,YMD` and `IntervalStyle=iso_8601`, so `timestamptz` reads `2026-12-05 08:00:00+00` and `interval` reads `P1D`.

## Logins

| Setting                     | Default        | Holds                                                                                                                                       |
| --------------------------- | -------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `AGENTAGE_DATA_SECRETS_DIR` | `/run/secrets` | `owner/<service>`: the owner URL of the service's database; `app/<service>`: the app login password; `guard`: the `agentage_guard` password |
| `AGENTAGE_DATA_PG_MIGRATE`  | `off`          | `on` turns on `POST /v1/migrate/:name` for postgres databases; `off` refuses it                                                             |

The app URL is the owner URL with the login `<owner>__a`; the control URL is the owner URL with `agentage_guard`. Both are read at the first call of a service, again every 5 minutes (5 seconds after a missing file), and again after a rejected password. A missing file is `UNAVAILABLE` for that service only. Five calls of one database run at a time; the sixth is `BUSY`. `/health` is `degraded` while a control connection is lost, and after a failed guard install or catalog check.

## Git

A database whose cloud type in `data.json` is `git` is one bare repo for each user: `<dataDir>/<user>/<ext>/git/<name>/repo.git`. The user comes from the `sub` of the user token, the extension from the service key and the name from `data.json`; no part of the URL names a user. A `global` git database and a used `<owner>.<name>` one are `UNDECLARED`.

| Route                                                           | Token         | Answer                                                     |
| --------------------------------------------------------------- | ------------- | ---------------------------------------------------------- |
| `GET /v1/git/:name/repo.git/info/refs?service=git-upload-pack`  | read or write | the ref advertisement; `404 NO_REPO` before the first push |
| `GET /v1/git/:name/repo.git/info/refs?service=git-receive-pack` | write         | the ref advertisement; the repo is made here at first use  |
| `POST /v1/git/:name/repo.git/git-upload-pack`                   | read or write | the fetch answer, streamed                                 |
| `POST /v1/git/:name/repo.git/git-receive-pack`                  | write         | the push answer, streamed                                  |

The service key and the user token are the same two headers as on the SQL route. Only smart HTTP is served: any other path or `service` is refused. Protocol v2 is used for a fetch only when the `Git-Protocol` header is exactly `version=2`.

Each request starts one `git upload-pack --stateless-rpc` or `git receive-pack --stateless-rpc` with a fixed argument list, no shell input, an environment built from nothing (no system or user config, an empty `HOME`), and a kernel data limit (`ulimit -d`). The service writes the repo config; every setting is also given on each start, so no hook runs, no alternates are used, objects are checked (`fsckObjects`), a force push is refused, and a fetch gets only objects that a ref reaches.

| Limit                     | Value                                                                           | Setting                        |
| ------------------------- | ------------------------------------------------------------------------------- | ------------------------------ |
| git processes at once     | 4; with more than one extension, one holds 3 at most                            | `AGENTAGE_DATA_GIT_PROCESSES`  |
| kernel data limit of each | 64 MiB                                                                          | `AGENTAGE_DATA_GIT_MEMORY_MB`  |
| repo size                 | 1 GiB; a push gets the room left as `receive.maxInputSize`                      | `AGENTAGE_DATA_GIT_REPO_BYTES` |
| push                      | 100 MiB                                                                         | `AGENTAGE_DATA_GIT_PUSH_BYTES` |
| fetch request             | 8 MiB after gzip                                                                | -                              |
| refs                      | `refs/heads/*` and `refs/conflicts/*`, 200 characters, 1000 in a repo           | -                              |
| time                      | 5 minutes for each git process; the body must arrive in the server request time | -                              |

A full process cap, or a second push to a repo while one runs, is `BUSY` (429). A repo over its size is `QUOTA`. When `git --version` fails at start, the git type is `UNAVAILABLE`; SQLite and postgres still serve. The worst memory of git is processes x 2 (git and its pack child) x the data limit: 512 MiB with the defaults.
