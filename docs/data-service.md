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

| Setting                     | Default        | Holds                                                                                                                                                                                           |
| --------------------------- | -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AGENTAGE_DATA_SECRETS_DIR` | `/run/secrets` | `owner/<service>`: the owner URL of the service's database; `app/<service>`: the app login password; `guard`: the `agentage_guard` password; `admin/<service>`: the password of the admin login |
| `AGENTAGE_DATA_PG_MIGRATE`  | `on`           | `on` turns on `POST /v1/migrate/:name` for postgres databases; `off` refuses it                                                                                                                 |

The app URL is the owner URL with the login `<owner>__a`; the control URL is the owner URL with `agentage_guard`. Both are read at the first call of a service, again every 5 minutes (5 seconds after a missing file), and again after a rejected password. A missing file is `UNAVAILABLE` for that service only. Five user calls of one database run at a time; the sixth is `BUSY`. Two admin calls run beside them. `/health` is `degraded` while a control connection is lost, and after a failed guard install or catalog check.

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

The four git routes above serve `repo.git`, in the folder of the database. Each of the four git routes has a second form for a named repo of the same database: `/v1/git/:name/:repo/repo.git/...`. That repo is at `<dataDir>/<user>/<ext>/git/<name>/<repo>/repo.git`. One named repo is one set of data of the user, as one vault. A repo name is a plain folder name: a letter or digit first, then letters, digits, `_` or `-`, 64 at most. Any other name is `BAD_NAME`, and no record is written.

`GET /v1/git/<name>` answers `{ success: true, data: [names] }`: the named repos of the caller that hold a ref, sorted. It reads the folders of the repos and starts no git. A repo that a refused push left empty has no ref, so the list does not name it. `DELETE /v1/git/<name>/<repo>` removes one named repo with its folder and answers `204`, also when the repo is not there. A drop is `BUSY` while a push of that database runs. The repo of the database itself is never listed, and it cannot be dropped there: `delete-user` removes a user.

The service key and the user token are the same two headers as on the SQL route. The admin door (Doors) takes both services, the list and the drop. Only smart HTTP is served: any other path or `service` is refused. Protocol v2 is used for a fetch only when the `Git-Protocol` header is exactly `version=2`.

Each request starts one `git upload-pack --stateless-rpc` or `git receive-pack --stateless-rpc` with a fixed argument list, no shell input, an environment built from nothing (no system or user config, an empty `HOME`), and a kernel data limit (`ulimit -d`). The service writes the repo config; every setting is also given on each start, so no hook runs, no alternates are used, objects are checked (`fsckObjects`), a force push is refused, and a fetch gets only objects that a ref reaches.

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

On `postgres` an admin call runs as the admin login of the service. That login passes both policies, so the call reaches every row of the extension's tables. The record names the user of the header. The service does not check that user against the rows that the SQL touches. So the SQL of the extension must name the user. The door is on only where the estate mounts `admin/<service>`: without it, the call is `UNAVAILABLE`.

On `git` an admin call serves the repo of the named user, to fetch and to push. Each HTTP request of git writes its own record, before the service opens the repo. The `op` is the git service and the `route` is the request line, so a clone or a push leaves two records or more. A refused record leaves the folder of the user untouched.

| Door   | Proof                                                                                                                                                                             | Reaches                                                                                                            |
| ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| user   | service key and `Bearer aga_<xt token>` with scope `<ext>:read` or `<ext>:write`                                                                                                  | `<dataDir>/<sub>/<ext>/...` of the token's `sub`; a `global` database is `UNDECLARED`                              |
| system | service key, `system: true` for the service in `data.json`, and no `authorization` header                                                                                         | `<dataDir>/_global/<ext>/sqlite/<name>/db.sqlite` of a `global` database only; any other call with no token is 401 |
| admin  | service key, an `xt_` token with scope `<ext>:admin` (only auth mints it), `x-agentage-admin-reason` (1 to 200 printable characters), `x-agentage-admin-user` (one other user id) | `<dataDir>/<user>/<ext>/...` of the named user, after the audit record                                             |

`x-agentage-for-user` is always 403: a call with no user token never names a user. A service with no system grant and no token gets 401, as before. The admin user header follows the `sub` rule (`^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$`), so `_global`, `..`, a path, an empty value, two values and the caller's own id are 403. The migrate route also takes a `global` sqlite database, so global data has a schema.

### Audit record

Before the data service opens any folder or file of the target user, it writes one row to the table `audit` of the postgres database `agentage_audit` (one for the estate, spec section 7). If the write fails, the call is 503 with a message that starts `NO_AUDIT` and nothing is opened (fail closed). The row holds `at`, `apphost`, `extension`, `database`, `type`, `admin_sub`, `jti`, `reason`, `target_user`, `op`, `route` and `agcid`; never SQL text, parameters or rows. One log line `data.admin` carries the same fields without the reason.

The writer URL (login `agentage_audit_writer`) is the file `audit` in `AGENTAGE_DATA_SECRETS_DIR`, read at each write. The estate makes the table (`AUDIT_TABLE_SQL` in `src/audit.ts`) and grants the writer `INSERT` only. No extension login and no route of the data service names that database, so an extension cannot read, change or remove a row through SQL, migrate or git.

## Operator commands

Commands in the image, run by the estate operator on the stores node as `docker exec <container> ops <command>` (the entry is `packages/data/dist/ops.js`). They are not HTTP routes, so no extension can reach them. Each one reads `AGENTAGE_DATA_DIR` (default `/data`); archives go to stdout, messages to stderr. The copy is made in a temp folder under `TMPDIR` first, then streamed by `tar`.

| Command                                   | Does                                                                                                                                       |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `export-user <user>`                      | a tar of `<user>/` across all extensions and types; git repos as bare repos; the postgres rows as JSON lines                               |
| `snapshot`                                | the backup tar of every user, `_global` and `_migrations`: `<top>/<ext>/sqlite/<name>/db.sqlite`, `<top>/<ext>/git/<name>.bundle`          |
| `delete-user <user> --yes [--files-only]` | the service closes the handles of the user, then the command removes the rows on postgres and `<data>/<user>/`; prints each with its count |

- `snapshot` has the member layout that `scripts/backup-data-node.sh` of the estate checks (no dot part, no link). A repo with no ref has no bundle. A named repo of a git database is a bundle too, one folder deeper: `<top>/<ext>/git/<name>/<repo>.bundle`.
- `<user>` has the rule of the token `sub`: `_global`, `_migrations`, `..`, a `/` or an empty name is refused. A symbolic link in place of the user folder is refused. A link or special file inside is skipped (export, snapshot) or removed as a link (delete), never followed. Dot names (`.deleted`, temp folders) are not copied.
- The service stores the migrations of an extension in `<data>/_migrations/<ext>/<name>/`. A store that runs makes a staging folder `.stage-<uuid>` beside it. The start of the service removes each staging folder that is there: only a crash leaves one. A folder that cannot go stays, and the start names it in a warning.
- A SQLite file is copied with the SQLite online backup, so a file that the service writes meanwhile gives a clean copy. A repo with alternates is refused, as in the service.
- The rows of the user on postgres: each table of `public` is under the owned-table rule, so its column `owner` holds the user id. The commands reach the rows only in the container of the service. There they run as the admin login of each service (`admin/<service>`), the login of the admin door. Elsewhere each command says on stderr that the rows are not covered, and `delete-user` needs `--files-only`. When `data.json` names no postgres database, the commands say nothing of postgres.
- `delete-user` removes the rows first, a child of a key before its parent. Each table is one statement of 10 s at most: when one fails, the files stay and the command exits 1. The tables that went stay removed. Each statement reads the whole table, because no index on `owner` comes with the rule of the kit. An index on `owner` in the migration of the extension is what helps a big table. With `--files-only` the rows stay, and the command says so. A user with rows and no folder gets `no files of <user>` after the lines of the rows. When the removal of the folder fails or is refused, the rows are gone: fix the folder and run the command again.
- `export-user` writes the rows as JSON lines, one file by table: `<user>/<ext>/postgres/<database>/<table>.jsonl`. Each line is one row, a column by column, as postgres prints it. An ordinary table is read by itself: the rows of a child of an old-style `INHERITS` parent are in the file of that child. The folder `<user>/<ext>/postgres/<database>` and each file are written from new. The rows are read in pages of 100 at most: a page starts at one row and doubles while it stays under 4 MiB of text. The 4 MiB count bytes, as the reply cap does. A page over the reply cap of a call (16 MiB) is read again in two, down to one row. After a cut, the size of a page grows again: each page that passes adds one row. A page starts after the last row of the page before. The cursor keeps a row that a user writes meanwhile from shifting the others. The export is not one snapshot. A row updated after its page can be read again. A row written behind the cursor is left out. Each page reads the whole table. A page past the 10 s statement limit of a call ends the export with a time-out, for every user of that extension. A table whose name is not a file name stops the export before a folder goes. A place is written into a new folder beside its old export. The new folder takes its name when each table of the place is written. So a stop leaves the export that was there, and the folder of work goes. A stop still ends the export: `export-user` exits 1 with no archive, and the files are not exported either.
- `delete-user` runs under `docker exec` while the service runs. The command walks the folder first: the walk only reads, and it can be long. Then it asks the service on the ops socket to close the handles of the user. From that moment the service refuses each call of that user with `UNAVAILABLE` (503). The command removes the rows and then the folder, and releases the user at its end. Nothing goes before that close, so a refusal leaves the user as it was: the files and the rows. The service keeps the user in its memory only, for 10 minutes from its close. The user is free again when the command dies. A removal that takes longer, or a restart of the service during the removal, ends the refusal before the end. So run the command when no deploy of the service runs. Remove a folder that takes longer than 10 minutes by hand. The numbers of the report are those of the walk.
- The ops socket: the running service listens on `AGENTAGE_DATA_OPS_SOCKET` (default `/tmp/agentage-data-ops.sock`, a file of mode `0600` in the container). One line goes in and one line comes out, by connection. `close <user>` answers `closed <user>` when the handles of the user are closed. It answers `error <reason>` when a handle stays. From a `close` on, the service refuses each call of that user with `UNAVAILABLE` (503), until `release <user>`, which answers `released <user>`, or 10 minutes. So a caller sends `release <user>` after each answer but `closed`, and an operator can free a user by hand with that line. A line over 128 characters with no newline cuts the connection, with no answer.
- With no socket the port check decides, as before: the command removes the folder at once when the port refuses the connection. It refuses when the port answers, or is not proven stopped, and nothing is on the socket. An image before the ops socket needs the old way. Scale the service to 0, then run the image once with the same bind: `docker run --rm --entrypoint ops -v /var/lib/agentage/data/<host>:/data <image> delete-user <user> --yes --files-only`. The port check cannot see a service in another container: stopping the service is the duty of the operator.
- `split-git --from <bare repo> --ext <id> --dry-run` reads one shared bare repo of an extension and writes a report to stdout as JSON. It writes nothing else. The exit is 1 when a name is refused. It is 1 when a target is over the limits of the kit, or when the old repo does not fit one read.
- The old repo comes from a bind: `docker exec <container> ops split-git --from /old/<repo> --ext <id> --dry-run`. It must be a bare repo outside the data folder. The check follows real paths, so a link into the data folder does not pass.
- Its refs have three forms. `refs/vaults/<u>/<v>/heads/*` and `refs/vaults/<u>/<v>/conflicts/*` go to the named repo `<v>` of the git database `vaults` of the user `<u>`. `refs/users/<u>/state` goes to `refs/heads/main` of the repo of the git database `state`.
- The report counts the users, the vaults and the refs by kind. It gives one line by user. It names the first 50 refs that are left out, under `leftOutRefs`. The count of all of them stays under `leftOut`. A ref is left out when it has none of the three forms.
- A named repo over 1000 refs, or a user over 1000 named repos, is over the limits of the kit. The report lists each one under `over`, one line by target and one by user.
- A ref is refused when its user is not a user id of the data folder. It is refused when its vault is not a repo name of the kit. It is refused when its name is not a ref name of the kit, or over 200 characters. The report names each refused ref with its reason.
- The list of refs is read in one command of at most 256 MiB of lines. A repo over that ends with a refusal, and nothing is written.
- `--copy` puts each ref of the report into the repo of its user. It makes each repo as the service makes one. Then it fetches the refs and their objects from the old repo over the file protocol.
- `--copy` writes nothing with a refused name, and nothing with a target over a limit of the kit. The dry run is the report of what the operator settles first.
- `--copy` replaces the value of a ref of a repo of the plan. It removes a ref that the old repo no longer has. It is for the time before the cut only. After the cut it can put an old ref in the place of one that the extension wrote, and it can remove such a ref.
- A second read of the old repo ends the copy. The report counts the repos that the copy wrote and the differences. The exit is 0 with 0 differences. The exit is 1 when the old repo changed during the copy: run it again.
- A repo of the data folder that the old repo no longer feeds is named under `stale`, with the count of its refs. The copy does not touch it.
- A repo that is as the old repo has it now gets no git call. So a second copy takes the delta only.
- Each repo that the copy writes holds the value of its refs after the copy in `split-git.json`. An export and a snapshot hold refs and objects only, so a repo that comes back from a snapshot has no ledger.
