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

The app URL is the owner URL with the login `<owner>__a`; the control URL is the owner URL with `agentage_guard`. Both are read at the first call of a service, not at start. A missing file is `UNAVAILABLE` for that service only. Five calls of one database run at a time; the sixth is `BUSY`. `/health` is `degraded` while a control connection is lost.
