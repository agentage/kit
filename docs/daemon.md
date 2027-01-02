# The daemon

The local app host, `createDaemon` from `@agentage/apphost` (the app host program, `packages/apphost`). The part contract it builds on is in [part-image.md](part-image.md).

`localOnly(port)` from `@agentage/extension/host` is the guard of the daemon, as Express middleware.
A request needs the Host `127.0.0.1` or `localhost` at that port (`[::1]` is refused: nothing
listens there), no other Origin, and no `Sec-Fetch-Site` of `cross-site` or `same-site`, or it
throws a 403 `FORBIDDEN` for the error handler. With no port given, it compares against the port of
the socket the request came in on. `hostExtension(dir, { localOnly: true })` mounts it before
every route, at the port of the socket. A client checks support with `capabilities` from `/tool`
or `/host`:
`container` (`build --container`), `localOnly`, `installDisabled` (`POST /host/extensions` takes
`enabled: false`), `updateInstallation` and `withFileLock` (the exports below).

The daemon (`createDaemon`) answers `/api/{id}/*` from the child of that extension. It answers 404
`NOT_FOUND` for an id that is not installed or is disabled; a client does not retry it. It answers
503 `UNAVAILABLE` with `Retry-After` while the extension is starting or failed, or when a request
waited past `gateMs` for a change to end. The message is "<id> is starting | failed | changing: try
again", or "the daemon stops" once `stop()` began. A child that sends no answer headers in `answerMs` gets
504 `TIMEOUT` ("The extension did not answer in <ms> ms"). A 504, and a 503 "The extension did
not answer", can come after the extension applied the call: retry only an idempotent call. A
request counted on the old child before a swap is answered there while it drains (`drainMs`).

A running child answers only the parts its routes name. The daemon reads the child's
`/.well-known/agentage-extension.json` once per child and gives it to `combineHost`, as a cloud host
does. `/api/{id}` and `/files/{id}` need the `api` route, `/mcp/{id}` and `/connector/{id}` the `mcp`
route: else 404 `NOT_FOUND` ("<id> does not serve api | mcp"). A document the combine refuses
(another id, another version, not valid) gives no routes. No document (no answer in 1.5 s, a 5xx)
is 503 `UNAVAILABLE` with `Retry-After` ("<id> did not answer its discovery: try again"). The
failure is kept 5 s, then the next request reads again; requests that come during a read share it.

While a change is taken and not yet answered (queued too), `/health` lists it in `pending`:
`[{ op: "install" | "update" | "remove" | "reload", id?, source?, since, timedOut? }]`; the field is left
out when nothing is pending. An installer call past `installMs` stays listed with `timedOut: true`
until it ends, and a second installer call for that id meanwhile is 409 `CONFLICT` with that row
in `error.details`. So an installer that never ends keeps its id at 409 until the daemon restarts.
A `POST` for an id that is installed is 409 `CONFLICT` with `error.details`
`{ id, version?, source? }` of the entry that is there. A change that waits `installMs` for the
changes before it (the boot too) is 503 `UNAVAILABLE` and never runs. Once `stop()` begins, a
queued change is 503 `UNAVAILABLE` ("the daemon stops"), no child starts, and a child still
starting is stopped before `stop()` resolves.

`POST /host/extensions` with `enabled: false` records the extension (the installer runs for an
`{ id }`) and never starts it. At each boot the installer runs for a disabled `{ id }` entry too:
its folder is found and nothing starts, so `PATCH { settings }` and `PATCH { enabled: true }`
work after a restart. A failed installer keeps the entry disabled, with the reason in `error`.

A change writes `installation.json`, `settings.json`, then `secrets.json` (a remove writes them in
the other order, so a crash half way leaves no secret for a later install of that id). The daemon
changes its state and children only after all three are written. A failed write puts back the
files written before it, so the files, the list and the running child stay as they were. When that
put-back fails too, the daemon writes one warn line and `/health` lists the id in `unsynced`
(status `degraded`) until a later write of that id passes. Only a remove of an id deletes its
`settings.json` and `secrets.json` rows; a boot never does, whatever `installation.json` holds.

When `installation.json` cannot be read (`EACCES`, `EISDIR`), the daemon never writes it:
`/health` says `installation: "unreadable"` and `installationError`, and each change is 409
`INSTALLATION_UNREADABLE` until the file is fixed (unreadable at boot: also a restart). A file at
boot that is not JSON, has rows the installation schema refuses or an id twice, is kept as `installation.json.bad` and
replaced by the valid rows (the first of each id) the daemon runs; `/health` says
`installation: "invalid"`. A file that turns not JSON after boot is never written: each change is
409 `INSTALLATION_UNREADABLE` ("not JSON") until it is fixed. A `settings.json` or `secrets.json` that is not JSON,
or not an object of rows by id, is never written. Each change that reads it is 409
`SETTINGS_UNREADABLE` or `SECRETS_UNREADABLE`, with `details: { file, reason }`. A start that reads
it fails with that message. The reason is fixed words, never the file text. A daemon file that
cannot be written (`ENOSPC`, `EDQUOT`, `EROFS`, `EACCES`, `EPERM`) is 503 `UNAVAILABLE`. The
message names the file and the errno, and no temp file stays. A write that finds a daemon file
locked by another live process waits `lockMs`, then is 503 `UNAVAILABLE` naming the pid
("installation.json is locked by process <pid>: waited <ms> ms"). The data lock falls back to an
exclusive create on a volume with no hard links; an empty lock file is taken as being written for
1 s, then as stale. One starter at a time removes a stale lock (it holds `<dataDir>.lock.break`),
so of many starters at once only one takes it.

Refuse and restart. A new id whose first start fails is 400 `VALIDATION_ERROR` with
`details: { code: "START_FAILED", reason }`: its `installation.json` row goes, and its `data/{id}/`
only when this start made it (the data of an id that had a folder, and its settings and secrets
rows, stay). A `PATCH` that fails to start answers the same envelope and the old child runs again.
A declared secret of a server part with no value is checked before the fork: the install is kept,
state `failed`, error `needs secret <name>`; `PATCH { secrets }` starts it. A running child that
exits restarts after `backoffMs`, by the restarts since the last reset: in a tight loop the steps
are 1, 2, 4 and 8 s, and the 5th exit in `crashWindowMs` (10 min) is `failed`; 16 s is the cap for
later exits, once older exits left the window. A restart that does not start counts as an exit.
`failed` reads `exited 5 times in 10 min: <last words>`, with no more restarts. While it waits the
state is `starting`, the error `<last words>: restart in <ms> ms`. The last words are the last
stderr line that says why (an error line, an error log row's msg, or the thrown text; stack frames,
error properties, blank lines and the `Node.js v` line are skipped). Each secret value of 4 or
more characters that the child was given reads `***` there, in `/health`, the list and the log. A
`PATCH` that starts it (enable, configure, update), a reload, or `healthyResetMs` (10 min) healthy
on one child resets the count. A restart runs in the change queue; a change, remove or stop
cancels it. A store open that finds the data lock held by a live process retries every 100 ms up
to the open limit, then fails as before; on Linux a holder in state `Z` (exited, not reaped) is dead.

Reload. `POST /host/extensions/{id}/reload`, body `{}`, for a folder row only (a market row
is 400 `VALIDATION_ERROR`, a disabled one 409 `CONFLICT`, an unreadable `installation.json` 409
`INSTALLATION_UNREADABLE`). In the change queue (a second reload waits): requests wait at the gate
(`gateMs`), the child stops and its exit is awaited, `dist` is renamed to `dist.prev` and
`dist.next` is COPIED to `dist` (with no `dist.next` it restarts on `dist`), the new child starts
and must be healthy. Then 200 `{ id, version, state, pid, reloaded: true }`; the removal of
`dist.prev` and of the marker after that is best-effort (a warn line). `dist.next` is the
watcher's tree: the daemon never moves or deletes it. Not healthy: the copied `dist` goes,
`dist.prev` comes back, the last good build starts, 200 `{ ..., reloaded: false, refused: "<why>" }`;
the store rows stay. A rename or copy that fails (`EPERM`, `EBUSY`) answers the same way, not a 500.
`run/{id}/reload.json` records the folder and is written before the swap, removed after, and on a
remove of the id. At boot a marker of the row's own folder with a `dist.prev` is a cut reload: the
partial `dist` goes and `dist.prev` comes back; with no `dist.prev`, `dist` is never touched. A
reload exit is not a crash exit.

Two exports from `/host` write the daemon files under the kit's lock, for a client that moves
older files before the daemon starts:

- `updateInstallation(configDir, change, waitMs?)`: read, change and write `installation.json`,
  the path the daemon uses. It refuses a row the installation schema refuses or an id twice, and keeps a file that is
  not valid as `installation.json.bad` first. Call it only while no daemon runs on `configDir`: the
  daemon reads the file at its start and owns it after. When `daemon.json` names a live process
  that answers `/health` as that daemon, it is 409 `DAEMON_RUNNING`, unless the caller is that
  process.
- `withFileLock(file, fn, waitMs?)`: `fn` runs while `<file>.lock` is held, as for each daemon
  file; a live holder past `waitMs` (5 s) is 503 naming its pid.

Read-only readers of the same files, for a client that has no daemon to ask (the cli). They take no
lock and write nothing; a file that is not rows by id is refused as the daemon refuses it:

- `readSettings(configDir)` and `readSecrets(configDir)`: the rows by owner (an extension id or
  `shared`), then by bare key or secret name. A missing file has no rows.
- `readInstalledExtensions(configDir, folderOf?)`: each row of `installation.json` with its `id`,
  `version`, `enabled`, package folder `dir` and `manifest` (the parsed package). The folder is the
  row's `source`; for a row installed by version, `folderOf(row)` names it. A row with no folder or
  no readable manifest is left out, as the daemon leaves it out.

Each wait of the daemon has a bound, a `createDaemon` option:

| Option                        | Default                           | Bounds                                                                                   |
| ----------------------------- | --------------------------------- | ---------------------------------------------------------------------------------------- |
| `startMs`                     | `60000`                           | a forked child's port report; then `SIGKILL`, "reported no port in <ms> ms: killed"      |
| `healthMs`                    | `60000`                           | a new child's own `/health`                                                              |
| `drainMs`                     | `10000`                           | the open requests of an old child before it stops (then `SIGTERM`, `SIGKILL` after 5 s)  |
| `gateMs`                      | `30000`                           | a request held while its extension swaps children; then 503                              |
| `answerMs`                    | `60000`                           | a child's answer headers, from the start of the request; then 504                        |
| `lockMs`                      | `5000`                            | a write waiting for another process's lock of a daemon file; then 503                    |
| `installMs`                   | `660000`                          | one `Installer` call, then 504 (at boot the entry fails); a queued change, then 503      |
| `backoffMs`                   | `[1000, 2000, 4000, 8000, 16000]` | the wait before each restart of a child that exited                                      |
| `crashLimit`, `crashWindowMs` | `5`, `600000`                     | this many exits in the window is `failed`                                                |
| `healthyResetMs`              | `600000`                          | a child healthy this long has its restart count reset                                    |
| `userPollMs`                  | `2000`                            | how often the daemon reads `auth.json`                                                   |
| `dbMs`                        | `30000`                           | one `ctx.db()` call of a child on the daemon's handle; then `TIMEOUT`, the handle closes |

The 11 min of `installMs` is above the cli's npm bound (10 min) and below its client wait (12 min).

The daemon (`createDaemon`) answers `/health` with `service: "agentage-daemon"`, `pid`, `version`
and `protocol`, the values of `daemon.json`, so a client can prove which process it talks to. A
`PATCH {settings}` string becomes the type the manifest declares (`"5"` to `5`, `"true"`); any
other value, or an undeclared key, is `400 INVALID_SETTING`. A `PATCH` that changes nothing (the
same values and version, the entry already running or disabled as asked) is 200 and starts no
child; a `PATCH` of a failed entry starts it again. An `Installer` error with a string `code` (and
`status` 400, 404 or 502) is the client's error; any other error is a logged `500`. The daemon
calls the `Installer` again on every boot, once for each entry with a version, one at a time:
first the enabled ones (after the folder entries), then the disabled ones. So it must be idempotent
and fast for a version that is already installed. Its spec carries a `signal`, aborted only when
the daemon stops waiting (`installMs`); an installer that ignores it keeps running (`pending`
shows it).
Statuses, not codes, tell a retry: 503 `UNAVAILABLE` is worth a retry after `Retry-After`; 504
`TIMEOUT` means the call may still be applied.

## Routes, host token and seal

| Route                                 | Answer                                                                                                                                                                                                                                                                                                                      |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ANY /api/{id}/*`, `ANY /mcp/{id}`    | the child of that id, path kept; 404 envelope not installed or disabled; 503 `Retry-After: 5` not running                                                                                                                                                                                                                   |
| `GET /.well-known/agentage-host.json` | `{ host: "local", shell?: { package, version }, extensions: [{ id, version, parts, app?, agents? }] }` of the running extensions; `agents` is read from the agent files at each request ([part-image.md](part-image.md#discovery)); `app` = `{ title, icon?, order?, entry, css }` of an enabled, built app part; anonymous |
| `GET /health`                         | each entry adds `parts`, `seal` (`on`/`partial`/`off`), `restarts`; below the Node floor `seal: "off"`, `sealError`, `status: "degraded"`                                                                                                                                                                                   |
| `/host/*`                             | `Authorization: Bearer <hostToken>`: 401 `UNAUTHORIZED` with none, 403 `FORBIDDEN` with another                                                                                                                                                                                                                             |
| `GET /`, `GET /{id}/*`                | for a client that prefers HTML: the shell `index.html` (`no-cache`), 404 when `id` has no app, and 404 with the same page for a path outside `agentage.app.pages` of that app (when it has the key); others get the JSON 404                                                                                                |
| `GET /shell/*`                        | the `dist/` of `@agentage/shell-dashboard` (a dependency of the app host program; the daemon always serves it, `@agentage/shell-docs` is for a cloud host), or of the `shellDir` option; `shellDir: null`, no page and no `shell` key. A `chunk-<hash>.js` is immutable for a year, each other file is revalidated          |
| `GET /shell/session`                  | `{ user: { id, email? } \| null, host: "local", signIn? }`: `id` is the user the children run as (issuer checked, as the cli does), `email` from that `auth.json` (the fields a cloud app host sends, so both frames show one label); never a token. Signed out it adds `signIn: "/shell/sign-in"`, a fixed path            |
| `POST /shell/sign-out`                | only with the `signOut` option of `createDaemon`. Then `/shell/session` of a signed-in user names `signOut`. 403 unless `Origin` is the page's own. `{ success: true }` once signed out, 500 if it fails                                                                                                                    |
| `GET /shell/sign-in`                  | the page of the shell's Sign in link: "run `agentage setup` in a terminal" (a browser cannot start the cli). The desktop catches the link and runs the sign-in instead                                                                                                                                                      |
| `GET /shell/events`                   | server-sent events: `extensions` after each change, `app { id, entry, css }` after an app reload, `session { signedIn }` after a sign-in, sign-out or other change of `auth.json` (fetch `/shell/session` again)                                                                                                            |
| `GET /app/{id}/*`                     | the package's `dist/app`, also while the child is down; hashed files (chunks too) `immutable`, `index.js` and `app.json` `no-cache`                                                                                                                                                                                         |

The daemon reads no `primary`: the key of a cloud `installation.json` ([apphost.md](apphost.md)) round-trips but is ignored, and `/` stays the shell page at `/{id}/*` as the table above says.

`X-Agentage-App: <id>` on `/api/{other}/*`, `/files/{other}/*` or `/connector/{other}` is 403 `FORBIDDEN`: an app calls only its own
extension. The header is self-declared, so it is a guard against mistakes, not a boundary: a
request with no header, or with a false one, is not stopped. `POST /host/extensions/{id}/reload` with body
`{ "part": "app" }` restarts no child: it reads `dist/app/app.json` and sends the `app` event.

`hostToken` is new at each daemon start and is only in `daemon.json` (0600). The proxy drops an
`Authorization` that carries it, so no child sees it.

A child is forked with `node --permission --no-experimental-sqlite` (`node:sqlite` ignores the
permission model, so the child has none; its `ctx.db()` goes to the daemon, see below). It may read the `node_modules`
that holds the kit and the tree of its package (a folder row: the folder). It may read and write
`run/{id}` and `data/{id}`. It gets no child-process, worker, addon or WASI grant, with one
exception: a package with `store: git` gets `--allow-child-process`, because its part runs `git`. Its entry in `/health` says `seal: "partial"`; the daemon status stays `ok`. The `git`
process runs outside the permission model: it can read and write any path the user can. The grant
is not limited to `git`: the child may start any program (`sh`, `cat`), so for code the seal of this
child is off. This is accepted for first-party extensions only (memory). A symlinked
path is granted as given and as its real path. A kit checkout grants its package and its workspace
root, never a folder above the user's home.

A read grant that is the config folder, holds it, or is inside it refuses the start. Two trees of
the cli are left out: a tree in `extensions/trees`, and the tree of the package in
`extensions/packages/trees/<id>@<version>`. The error is `seal: the folder <path> would expose the
agentage config folder`. A grant with a `*` refuses the start too, because Node reads it as a
wildcard.

The secrets the package declares go to `run/{id}/secrets` (0600 files, 0700 folder). A shared
or used secret is the file `<owner>.<name>` there, only for a `shared.<name>` the package declares
or an `<owner>.<name>` in its `uses` that the owner marks `share`. They are
removed once the child reports its port. `TMPDIR` is `run/{id}/tmp`. A worker that asks for
`work` gets `AGENTAGE_WORK_DIR=run/{id}/work`, empty (0700) at each start. The daemon does not cap
its size and runs no egress proxy. The seal is on from Node
22.22.2 (22.x), 24.14.1 (24.x) and on each even major above 24; an odd major is off. Below the
floor the child still gets the flags where Node has `--permission` (22.13.0, 23.5.0, 24.0.0 and
newer), and `/health` says `seal: "off"`. Older Node starts the child with no flags.

Before the fork the daemon removes an old `data/{id}.lock` of a dead pid; a live one refuses the
start. It also removes a `run/{id}/store.lock` that no child of this id holds (a dead or reused
pid). A start that throws before the port removes the folders it made.

Limits: Node calls the permission model a seat belt, not a defence against hostile code. A symlink
placed from outside the seal is followed. The network is open.

## Agent runs

The daemon runs the agents of its extensions with one runner ([tool.md](tool.md#run-an-agent)). These paths have the same guard as the other daemon paths and need no token. A cloud app host runs no agents: it forwards these paths to the extension, and merges `/agent/_runs` from its extensions ([apphost.md](apphost.md#agent-paths-agentid)).

| Path                                        | Answer                                                                                            |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `GET /agent/{id}`                           | the agent rows of one extension, as in the host document; `meta.engine` is below                  |
| `POST /agent/{id}/{name}/runs`              | 201 `{ id, agent, version, status, session }`; with `"stream": true` the event stream             |
| `GET /agent/_runs`                          | the runs of the host, newest first; the query is below                                            |
| `GET /agent/{id}/_runs`                     | the same list for the agents of one extension                                                     |
| `GET /agent/{id}/{name}/runs`               | the runs of one agent, newest first; `limit`, `cursor`                                            |
| `GET /agent/{id}/{name}/runs/{run}`         | the row of a run, with `output?`, `steps?`, `error?`, `message?`, `limit?` and `sources?` (below) |
| `GET /agent/{id}/{name}/runs/{run}/events`  | the event stream of a run; `Last-Event-ID` continues it                                           |
| `POST /agent/{id}/{name}/runs/{run}/input`  | `{ id, status }`; the body `{ request, value }` answers an `input.required` event                 |
| `POST /agent/{id}/{name}/runs/{run}/cancel` | `{ id, status }`; no body; a run that has ended keeps its status                                  |

The body of a start is `{ input, session?, stream?, trigger? }`, for example `{ "input": { "question": "ping" }, "stream": true }`. The same `Idempotency-Key` within 10 minutes gives the same run of that agent. `trigger` is `manual` (the default) or `api`.

Runs of one agent with the same `session` form one conversation. `session` is a string of the client, 200 characters at most. A session id must be unique for one conversation and hard to guess, because a caller that knows it gets the earlier turns of that conversation.

- A run gets the question and the answer of the earlier runs of its session that completed, oldest first. It does not get their tool results.
- The limit is the last 6 turns and 8,000 characters. The oldest turns go first. A newest turn over the limit is cut and ends with `[cut]`.
- Another agent, or another provider of the engine, gets none of these turns. A session that no run has is a new conversation.
- The turns come from the [run records](#run-records) on this machine, never from a session store of the SDK. The `fake` engines ignore them.

A row is `{ id, agent, version, status, trigger, where, model, startedAt, ms, usage, title? }`. `ms` of an open run is its time until now. `title` is the first 80 characters of the question; it stays on the machine.

One run adds keys to its row. `output` is the answer, and `steps` is `[{ call, tool, ok, ms }]`. A failed run has `error` and `message`, and an expired run has `limit`. The values are those of the final event ([tool.md](tool.md#run-an-agent)); a list does not have these keys. With `cite: true` in the agent file as it is now, a text answer adds `sources`, `[{ path, read }]`.
A run that a stop of the process cancelled has `reason`.

The query of `GET /agent/_runs` is `limit` (1 to 100, default 20), `cursor`, `status`, `agent` and `trigger`. A filter takes one value or a comma list, for example `status=failed,expired`. The `meta` of a list is `{ nextCursor, total }`: `nextCursor` is `null` on the last page, and `total` counts every match. A call with the app header of `useAppHost().api` gets the runs of that app only.

An event stream is `text/event-stream`. Each message has `id: <seq>`, `event: <type>` and `data: <the event as JSON>`. The stream ends after the final event. A client that closes the stream does not cancel the run.

- The agent file is read at each start, so an edited prompt is used by the next run with no restart. `run.started` has the `hash` of the file.
- A tool call goes to `/mcp/{id}` of the daemon.
- The records are in `<config>/runs/`, so a restart keeps the runs ([Run records](#run-records)).
- Each run has a work folder `<config>/agents/work/<run id>/` (0700). The daemon removes it after the engine has stopped, and removes at its start what a crash left.
- A stop of the daemon cancels each open run and waits until its engine has stopped.

| Status | Code                 | When                                                                                                 |
| ------ | -------------------- | ---------------------------------------------------------------------------------------------------- |
| 400    | `VALIDATION_ERROR`   | the path, the query, a header or the body is not valid, or a limit of the file is over the maximum   |
| 404    | `AGENT_NOT_FOUND`    | the extension is not installed or is disabled, or it has no such agent                               |
| 409    | `AGENT_REFUSED`      | the file does not parse, has the map form of `tools`, or has a write scope                           |
| 404    | `RUN_NOT_FOUND`      | the agent has no such run                                                                            |
| 409    | `REQUEST_NOT_OPEN`   | the run has ended or does not wait for this `request`                                                |
| 503    | `UNAVAILABLE`        | an extension that is installed by version has no folder yet; `Retry-After: 5` says when to try again |
| 503    | `ENGINE_UNAVAILABLE` | the engine setting is bad or the Copilot SDK is absent; the message names what is missing            |

### The engine of the daemon

The daemon reads these variables once, at its start. A bad setting does not stop the daemon: each start of a run answers 503.

| `AGENTAGE_AGENT_ENGINE` | Also needs                                                                               | Model of a run                              |
| ----------------------- | ---------------------------------------------------------------------------------------- | ------------------------------------------- |
| not set, or `copilot`   | the Copilot SDK (below) and a Copilot sign-in                                            | the model for the `model` tier of the agent |
| `own-key`               | the SDK, `AGENTAGE_AGENT_BASE_URL`, `AGENTAGE_AGENT_API_KEY`, `AGENTAGE_AGENT_MODEL`     | `AGENTAGE_AGENT_MODEL`                      |
| `local`                 | the SDK, `AGENTAGE_AGENT_BASE_URL` on `127.0.0.1` or `localhost`, `AGENTAGE_AGENT_MODEL` | `AGENTAGE_AGENT_MODEL`                      |
| `fake`, `fake-loop`     | nothing; tests only                                                                      | the name of the engine                      |

The daemon looks for the SDK beside the app host, then in `<config>/agents/sdk/node_modules`. With a cli that is installed globally, install it there:

```sh
npm install @microsoft/copilot-sdk@2.0.16 --prefix ~/.agentage/agents/sdk
```

The next run finds it, with no restart of the daemon. [The Copilot engine](#the-copilot-engine) says who gets the text for each provider.

`GET /agent/{id}` tells a client the same before the first run: `meta: { engine: { provider, ready, problem? } }`. `provider` is `copilot`, `own-key`, `local` or `fake`.
With `ready: false`, `problem` is the sentence of the 503. It never has the key or the address. An unknown engine name gives `provider: "copilot"` with `ready: false`.
`ready: true` does not check the sign-in, the key or the model server: a wrong one fails the run.

## Shared values and databases

Sharing is declared in the manifests only: the owner marks `share`, the consumer lists `uses`.
There are no grants in `installation.json`. The daemon decides from the manifests on disk; a
child's word is never trusted.

**Files.** `settings.json` and `secrets.json` hold a row per extension id and one row `shared`
(a reserved id) for the `shared.<key>` values. A write is atomic (a temp file, then a rename) and
takes the lock of the file; a read takes no lock and sees the old file or the new one, never half
of one. `secrets.json` stays 0600.

**Value API** (host token, for `agentage config`). `PATCH /host/extensions/{id}` with
`{ settings, secrets }` of bare keys still works.

| Route                       | Body or query                                                                                       | Answer                                                                                                                                                                                                                                       |
| --------------------------- | --------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /host/values[?owner=]` | `owner`: an id or `shared`; none lists all                                                          | `[{ owner, settings: [{ key, type, enum?, value, source: "default" \| "set", share? }], secrets: [{ key, set, share? }] }]`; the `shared` row adds `declaredBy` (and `conflict`) to each key. Never a secret value. 404 for an unknown owner |
| `PATCH /host/values`        | `{ settings?: { "<owner>.<key>": value \| null }, secrets?: { "<owner>.<name>": string \| null } }` | `{ changed: [keys], restarted: [{ id, version, state, pid?, error? }] }`; `null` unsets                                                                                                                                                      |

A key is `<id>.<key>` (declared by that installed extension, not a `shared.` key) or
`shared.<key>` (declared by at least one installed extension). A setting value that is text
becomes the declared type. Each key is checked before anything is written: 400
`VALIDATION_ERROR` with the code `INVALID_SETTING`, `INVALID_SECRET`, or `SHARED_CONFLICT` when
two installed extensions declare that `shared.<key>` with another type or enum. The answer of
an error never holds a secret value sent.

**Start.** Before the fork the daemon runs `resolveShared` with the manifests of the installed
owners and the stored values. `AGENTAGE_SHARED_SETTINGS` gets the `shared.<key>` and used values;
own values go in `AGENTAGE_SETTINGS` as before. With no stored `shared.<key>` each extension sees
its own declared default; a stored one wins for all. A start is `failed` with the reason, and
the row is kept, when a used owner is not installed (`uses keeper.color: no extension keeper is
installed`), a key is missing or not shared, a `:write` use meets a `read` share, or the
extension declares a `shared.<key>` that an earlier row of `installation.json` declares with
another type or enum (`setting shared.nick: a declares string, b declares integer`). The
redaction of the output covers the shared and used secret values too.

**Restarts.** After each change (value PATCH, the old configure path, add, remove, reload or
update) the daemon resolves every other enabled row again. Each row is compared with what its
last start resolved (kept in memory, as a reload edits the files before it runs): the values of
a child that started, or the refusal of a start that sharing refused. A row with no start yet is
compared with the files before the change. A row that differs restarts, and fails by name when
its access is gone (`uses keeper.notes:write: keeper shares database notes to read only`,
`uses keeper.token: keeper does not share secret token`). So a failed consumer starts again when
its owner is added, reloaded, updated or removed, or a stored value changes, and its access now
resolves. A failed row gets at most one start for each change, and its exits are not reset: a
row that fails for its own reason does not loop. At boot a consumer that
started before the folder of its owner was known starts once more after the other rows.

**Databases.** A sealed child sends each `ctx.db()` call over its fork IPC channel (advanced
serialization, so a BLOB and a bigint cross as they are). The daemon knows the child by the
channel, never by a field of the message. It takes the database and its mode from the
manifests at that child's start: an own database is `own` (its handle opens as `write`, as in the cloud), a `uses` entry matched against the
owner's `share` is `read` or `write`; any other name is `UNDECLARED`. Each open database of a
child runs in its own process (`openDatabase`), so a slow query never blocks the daemon. A
call past `dbMs` answers `TIMEOUT` and that process gets `SIGKILL` (a worker thread cannot be
stopped inside SQLite); the next call opens again. A
reply over 10000 rows or 16 MiB is `TOO_LARGE` (checked once SQLite has read the rows). A call over 8 MiB or with more than
999 params is `TOO_LARGE`, and a child with 32 calls open gets `BUSY` for the next one. The handles of a child close when it exits, those
on an owner's files close before its remove (and none opens until it starts again), and all
close when the daemon stops. A daemon on Node with no `setAuthorizer` (below 24.10) refuses every
call of every child with `NO_AUTHORIZER`, because without it a child could `ATTACH` a file outside its folder
through the daemon's handle. The file of a database is
`data/<user>/<owner>/sqlite/<name>/db.sqlite`, where `<user>` is the daemon's user (`AGENTAGE_USER_SUB`),
or `_local` when no one is signed in. A `global` database is in `data/_global/<owner>/...`. A user name that is
not a safe folder name (the data service's rule: a letter or digit, then letters, digits, `_ -`, 64 at most; and not an extension id) is refused. The files are outside
`data/{id}/`, so a sealed child can read and write only its own `data/{id}/` and never a database file. At the first open the daemon moves
an old `data/<owner>/sqlite/<name>.db` (with `-wal` and `-shm`) to the new place by rename, logs one line, and never
overwrites a new file (when both exist, both stay, the new one is used, and each open logs a warn line): a failed move fails the open and leaves the old file. A shared database opens in the owner's
folder under the same user. `extension remove --purge` deletes `data/{id}/` and the owner's folder of the current user (not `_global`).

`ctx.runAs(sub, ...)` (a worker with the manifest grant) acts on the daemon for the signed-in user
only, with no token, since the daemon adds that user to each call: any other `sub`, or no signed-in
user, is `FORBIDDEN`, and `ctx.grantFor` answers granted (the manifest scopes) for that user only.
The other rules of the cloud hold: a verb outside `system.scopes` is `FORBIDDEN`, a git database
and a call after `fn` ended are `NOT_ALLOWED`.

`ctx.db()` on the daemon and in the cloud (proof: `packages/data/src/client-contract-local.test.ts`):

| Item                                            | Daemon                                     | Cloud (data service)                                                                                |
| ----------------------------------------------- | ------------------------------------------ | --------------------------------------------------------------------------------------------------- |
| Call, handle, `mode`, values (BLOB, bigint)     | same                                       | same                                                                                                |
| Schema and pragmas at run time                  | `NOT_ALLOWED`: only migrations change it   | same                                                                                                |
| `ATTACH`, a value over 16 MiB, caps, SQL errors | same codes                                 | same codes                                                                                          |
| File size                                       | 1 GiB, then `QUOTA`                        | 1 GiB by default, then `QUOTA`                                                                      |
| Path                                            | `data/<user>/<owner>/sqlite/<name>/`       | `/data/<user>/<owner>/sqlite/<name>/` (a system global one: `/data/_global/<owner>/sqlite/<name>/`) |
| User                                            | the signed-in user, or `_local`            | the token's `sub`; none is `NO_CALLER` (a system global one has no user)                            |
| `admin()`                                       | `LOCAL_ADMIN`: no data service on the host | the admin door of the data service                                                                  |
| A read token                                    | none: the user reads and writes            | a `read` handle                                                                                     |
| Type `postgres`                                 | PGlite, under the same rule                | owned-table rule                                                                                    |
| Type `git`                                      | `a folder where the child itself runs git` | a bare repo for each user                                                                           |
| Shared and global databases                     | served                                     | only a global sqlite one of an extension with `system`; else `UNDECLARED`                           |

A local postgres database runs on PGlite in the database process, in `data/<user>/<owner>/postgres/<name>/`. One process opens its folder: when two children open the same database, the second open waits 5 s and then answers `BUSY`. An open database takes about 400 MiB of memory in its process.

A local git database is the folder `data/<user>/<owner>/git/<name>/`. The daemon makes the folder and names it in the env of the child. The child gets the write grant on that folder and a child process. So it runs git itself, and its seal is `partial`, as for a git store. SQL on it is `NOT_ALLOWED`.

**Estate.** A cloud or estate app host serves no `databases` (unless its env has `AGENTAGE_DATA_URL`, the
data service) and no non-empty `uses`: `assertEstateServes(pkg, env)` and `estateRefusals(pkgs, env)` in
`packages/apphost/src/estate-refusal.ts` refuse them with `LOCAL_ONLY`. The cloud program reads no manifest today, so no route calls them
yet.

## The Copilot engine

`createCopilotEngine({ load?, env?, retryMs?, log? })` in `packages/apphost/src/agent/copilot-engine.ts` is an `AgentEngine` on the Copilot SDK
([tool.md](tool.md), "Run an agent"). Each run has its own runtime, a child process. The SDK is an optional peer, because its runtime
is about 256 MB. A run without it fails and says to run `npm install @microsoft/copilot-sdk@2.0.16`; `load` takes it from another folder.

| `model.provider` | Needs               | Who gets the prompt, the input and the tool results                          |
| ---------------- | ------------------- | ---------------------------------------------------------------------------- |
| `copilot`        | a Copilot sign-in   | GitHub Copilot and its model vendor; the runtime also calls `api.github.com` |
| `own-key`        | `baseUrl`, `apiKey` | only the host of `baseUrl` (an OpenAI-shaped API)                            |
| `local`          | `baseUrl`           | only a model server on `127.0.0.1` or `localhost`                            |

With `copilot`, the `model.name` `fast`, `balanced` or `strong` is a model of `COPILOT_MODELS`; any other name goes to the SDK as it is.
The rules of each run (proof: `copilot-options.test.ts`):

- Built-in tools and the GitHub MCP server are off: a run has only the tools in `allow`, from one MCP endpoint on this machine.
- The prompt of the agent file replaces the system prompt. Telemetry is off, and the engine never turns on the session sync.
- Earlier turns (`RunSpec.history`) go into the new session as user and assistant messages, before the prompt. The provider gets their text.
- An old answer is never a part of the prompt or of the instructions of the agent: it keeps the role of an assistant message.
- The child gets a short list of variables, not the env of the daemon. Only `copilot` gets the home folder and the GitHub tokens.
- A failed run has the text of the SDK and its codes, for example `(HTTP 401, authentication)`. A refused Copilot sign-in also gets a next step.
- `no_account` means that the runtime found no usable account and sent no request to a model. It does not say why.
- One known cause: each of the three `gh auth token` calls of the runtime fails or takes more than 5 seconds.
- The other known cause: the account request to GitHub fails, for example at the API limit.
- After `no_account` with no turn, the engine waits 3 seconds and starts one new child. A second failure ends the run.
- It does the same when the SDK says `Session authentication changed` at the session start: there only the first lookup failed.
- The log of the daemon then has the line `the account lookup failed once; trying again`.
- No other error starts a run again, so a model request or a tool call never runs twice.
- A token, a key or a header value in a message becomes `***`.
- The runtime writes the full transcript to `workDir`: the host gives each run its own folder and removes it after the run.

## Run records

`createFileRunStore({ dir, notes? })` keeps the record of each agent run in files on the machine; the daemon
uses its config folder as `dir`. Each run
has a folder `<dir>/runs/<run id>/`: `events.jsonl` holds one event for each line, and `run.json`
holds the summary for lists, with `title` and `trigger`. A run with a `session` also has `turn.json`:
the session and the full question, for the next run of that session. The events hold the text of the user, so only that user can read
them (folders 0700, files 0600). The store sends them nowhere. A run that did not end before its
process stopped shows as `failed` with the error `internal`, and its files do not change. Records
stay until the user deletes the folder.
