# Changes of `@agentage/apphost`

What a user of the package sees, by version. A version with no note is not listed. The [releases](https://github.com/agentage/kit/releases) list every commit.

## 0.14.28

- It carries `@agentage/shell-dashboard` 0.7.16 and `@agentage/shell-docs` 0.4.7, and needs `@agentage/extension` 0.30.30 or later.

## 0.14.27

- The daemon can offer a sign-out.
- It carries `@agentage/shell-dashboard` 0.7.15 and `@agentage/shell-docs` 0.4.7, and needs `@agentage/extension` 0.30.30 or later.

## 0.14.26

- It carries `@agentage/shell-dashboard` 0.7.14 and `@agentage/shell-docs` 0.4.7, and needs `@agentage/extension` 0.30.30 or later.

## 0.14.25

- Recover when a shell file is refused.
- It carries `@agentage/shell-dashboard` 0.7.13 and `@agentage/shell-docs` 0.4.6, and needs `@agentage/extension` 0.30.29 or later.

## 0.14.24

- The daemon sign-in page in the new look.
- sign-in providers in the signed-out session.
- A remote row can name another host of the site.
- It carries `@agentage/shell-dashboard` 0.7.12 and `@agentage/shell-docs` 0.4.5, and needs `@agentage/extension` 0.30.29 or later.

## 0.14.23

- It carries `@agentage/shell-dashboard` 0.7.11 and `@agentage/shell-docs` 0.4.4, and needs `@agentage/extension` 0.30.27 or later.

## 0.14.22

- Serve an extension through a version mismatch.
- It carries `@agentage/shell-dashboard` 0.7.10 and `@agentage/shell-docs` 0.4.3, and needs `@agentage/extension` 0.30.26 or later.

## 0.14.21

- It carries `@agentage/shell-dashboard` 0.7.10 and `@agentage/shell-docs` 0.4.3, and needs `@agentage/extension` 0.30.23 or later.

## 0.14.20

- The served document of a cloud app host lists the agents of each extension, as `extensions[].agents` (`docs/part-image.md`).
- `GET /agent/_runs` on a cloud app host gives the runs of the caller across the extensions. `meta.failed` names an extension with no answer (`docs/apphost.md`, "The runs of the host").
- One such list counts one hit of the sign-in address limit.
- The local app host also has `GET /agent/{id}/_runs`, the runs of one extension (`docs/daemon.md`, "Agent runs").
- Order: the package `@agentage/extension` first, then the host program. An extension needs a release on `@agentage/extension` 0.30.22 to appear in these lists.
- It carries `@agentage/shell-dashboard` 0.7.10 and needs `@agentage/extension` 0.30.22 or later.

## 0.14.19

- A cloud host forwards `/agent/{id}` and the paths below it to the public api part of the extension, with the credential rules of `/api/{id}`. `/agent/_runs` stays a 404 (`docs/apphost.md`, "Agent paths").
- The daemon names `cloud` on each agent of the host document, and starts an extension whose optional secret has no value.
- One request to the merged `/mcp` counts one hit of the address limit, for any number of sources.
- When a rate limit takes a source away, `tools/list` at `/mcp` answers HTTP 429, code `RATE_LIMITED`, with `Retry-After`, never a shorter list.
- The 429 needs `@agentage/extension` 0.30.21 and `@agentage/apphost` 0.14.19 together.
- With no good view, a `tools/call` at `/mcp` answers `<id> is not available now. The call was not sent.`
- A failed list read of a source is kept for 5 s, so a silent source does not make each `tools/list` take 30 s.
- It carries `@agentage/shell-dashboard` 0.7.10 and needs `@agentage/extension` 0.30.21 or later.

## 0.14.18

- The document of the merged endpoint names the scopes `mcps:read`, `mcps:write` and `offline_access` on a host with `"view": "mcps"`, so an OAuth client at `/mcp` asks them (`docs/apphost.md`, "One MCP endpoint for many ids").
- `/mcp` gives the instructions of the sources, names the missing scope in a refusal, answers -32602 for wrong `params`, and cuts a tool name in an error at 64 characters.
- A `tools/call` at `/mcp` does not wait for the list of its source. A batch with two requests of one id is a 400.
- The kept lists, instructions and views of `/mcp` are at most 32 MB each. A token is not used after the `exp` of the JWT it was made for.
- `shell.preferences` of `installation.json` names the path of the user preferences; with no key it is `/api/platform/preferences` (`docs/installation.md`).
- `shell.hosts` of `installation.json` names the hosts that an admin switches between, such as `["platform", "admin"]`. With no key the shell shows no switch, also on the hosts that had it before (`docs/apphost.md`).
- A 401 through an alias keeps its other headers when they came as a list.
- It carries `@agentage/shell-dashboard` 0.7.9 and needs `@agentage/extension` 0.30.19 or later.

## 0.14.17

- A cloud host takes the key `aliases`: another public address of an MCP part is a complete OAuth resource, with its own resource document and 401 (`docs/apphost.md`, "Another address of an MCP part").

## 0.14.16

- The daemon runs the agents of an extension: `/agent/{id}` lists them, and the run paths start, stream, list, read, answer and cancel a run (`docs/daemon.md`). It needs `@agentage/extension` 0.30.18 or later.
- The engine of a run is the Copilot SDK by default; `AGENTAGE_AGENT_ENGINE` sets `own-key` or `local` (`docs/environment.md`). The SDK is an optional package that the daemon looks up at each start.
- Run records are files under `<config>/runs/`, so the run lists stay after a restart. Each run has its own work folder, removed when the engine has stopped.
- A run with a `session` gets the earlier turns of that session, from the records on the machine (`docs/daemon.md`).
- The detail of a run says why the run ended (`error`, `message`, `limit`) and has `sources`, the notes that the answer cites.
- A failed sign-in of a run names its cause and a next step. When the SDK finds no account at the start, the daemon starts the run once more after 3 seconds.
- `meta.engine` of `/agent/{id}` says that the SDK is absent after its folder is removed.
- The daemon sends the cli version header to core.
- The router of a cloud host refuses a credential that is on the revoked list of auth, on every path where it swaps the credential (`docs/apphost.md`).

## 0.14.15

- `gateway.view` in `installation.json` names the extension that answers which sources and tools are on for a caller on `/mcp` (`docs/apphost.md`).
- `/mcp` also serves the sources on core: a gateway source that is in `remotes` is called at core, and `accepts` of core must name its id (`docs/apphost.md`).

## 0.14.14

- The `gateway` key of `installation.json` turns on `/mcp`: one MCP server with the tools of every source (`docs/apphost.md`). It needs `@agentage/extension` 0.30.16 or later.

## 0.14.13

- A cloud host with a sign-in service serves `POST /shell/sign-out` also with no `shell` key, and `/shell/session` names it (`docs/apphost.md`).

## 0.14.12

- The router samples its rows of `/.well-known/` reads, as the kit does since 0.30.12.

## 0.14.11

- The apphost carries `@agentage/shell-dashboard` 0.7.8: four more icons for the app menu.

## 0.14.10

- The apphost carries `@agentage/shell-dashboard` 0.7.7: the user can reorder the apps in the left panel.

## 0.14.9

- A cloud host codes static text (the shell files, the shell page and the app files) with br or gzip, and adds `Server-Timing` with the exchange and upstream waits to each answer it forwards ([docs/apphost.md](https://github.com/agentage/kit/blob/master/docs/apphost.md)).

## 0.14.8

- The apphost carries `@agentage/shell-dashboard` 0.7.6: the app row icons show in the extension colour.

## 0.14.7

- `/shell/session` of a cloud cookie session names the user's own auth role as `user.role`, and the apphost carries `@agentage/shell-dashboard` 0.7.5: an admin on the `platform` or `admin` host switches between the two beside the logo.

## 0.14.6

- The apphost carries `@agentage/shell-dashboard` 0.7.4: a cloud host shows its name right of the logo.

## 0.14.5

- One slow or failed discovery read of a part no longer marks it down: the router keeps the last document for one missed read, and a second miss in a row marks the part down as before (`docs/apphost.md`).

## 0.14.4

- The apphost carries `@agentage/extension` ~0.30.4 and `@agentage/shell-dashboard` 0.7.3: the shell hides the apps that the user switched off, and the manifest takes the optional key `agentage.app.shell`.

## 0.14.3

- The apphost carries `@agentage/extension` ~0.30.3, and the router passes an exchange token only for an id in `accepts`.

## 0.14.2

- The apphost carries `@agentage/extension` ~0.30.2.
  - A cloud `installation.json` takes the optional keys `remotes` (the router forwards `/api/{id}/*` of these ids to `AGENTAGE_CORE_URL` with an exchange token of the id) and `accepts` (only for these ids the router passes an exchange token of the id as sent; no key: every such token is a 401).
  - An actor token is never passed (`docs/apphost.md`, "Remote api rows" and "Accepted exchange tokens").

## 0.14.1

- A cloud `installation.json` row takes an optional `"admin": true` flag: the host asks the exchange for a wide token with the plain `admin` scope, and the router passes a plain admin `xt_` bearer through. It needs `@agentage/extension` ~0.30.1; a row without the flag behaves as before.

## 0.14.0

- The apphost carries `@agentage/extension` ~0.30.0 (`ctx.runAs` and the check rules on user data); nothing else changed.

## 0.13.0

- The host document row carries `icon` and `color` of an extension, also for one with no app part. It needs `@agentage/extension` ~0.29.0.

## 0.12.4

- The cloud `installation.json` takes an optional `access` key (`docs/apphost.md`, "Access by role"): a host for the `admin` role only. Another role gets a redirect to `else` on a page and the 403 envelope on any other route. The start is refused when `access` is set with no sign-in service.

## 0.12.3

- The carried shells are `@agentage/shell-dashboard` 0.7.2 and `@agentage/shell-docs` 0.4.2: the phone menu button of the docs shell is centred on the logo, and the Hosts choice shows in the desktop app only.

## 0.12.2

- The carried docs shell is `@agentage/shell-docs` 0.4.1, and a path outside `agentage.app.pages` of an app row gets the shell page with status 404 in the router and the single-container host (an app with no `pages` key is as before). It needs `@agentage/extension` ~0.28.1, for `isKnownPage`.

## 0.12.1

- The carried dashboard shell is `@agentage/shell-dashboard` 0.7.1: a row of the navigation drawer takes a tap on a phone.

## 0.12.0

- The daemon serves a local Postgres and a local git database for `ctx.db()`, the host reaches the data service of the cloud (`serviceIngest` in `installation.json`, `docs/apphost.md`), the logs ingest skips the exchange, and a page answers for any `Accept`, for HEAD and with a default 404.
  - It carries `@agentage/shell-dashboard` 0.7.0 and `@agentage/shell-docs` 0.4.0, and it needs `@agentage/extension` ~0.28.0.

## 0.11.2

- The carried docs shell is `@agentage/shell-docs` 0.3.2: the drawer of the docs shell works again below 1024 px, where the utilities of the navbar component used to keep a full width column on the page and squeeze the article to width 0.

## 0.11.1

- The carried docs shell is `@agentage/shell-docs` 0.3.1: the route that it gives the app keeps its identity between renders, so the app of a primary host no longer restarts its effect on the shell and does not hit the maximum update depth at `/` and `/<page>`.

## 0.11.0

- A cloud host with a shell can also name one primary extension, `primary` in `installation.json`: the shell shows its app at `/` and `/<page>`, and its api part answers the files at `/` with the path kept, so the root routes of that api part (`ctx.rootRoute` in the kit) serve them.
  - A host with no primary routes as before; the daemon reads no primary. [docs/apphost.md](https://github.com/agentage/kit/blob/master/docs/apphost.md) has the rules.

## 0.10.0

- A cloud host carries two shells, `@agentage/shell-dashboard` (default) and `@agentage/shell-docs`, and `shell.package` in `installation.json` selects one; any other name is refused with the carried names. The daemon serves the dashboard shell.

## 0.9.0

- The host has the router exchange behind `AGENTAGE_EXCHANGE_ALL` and the data service wiring, and `ctx.db()` follows the data service rules. It needs `@agentage/extension` ~0.26.0.

## 0.8.5

- The host holds shared values and a database broker, and it needs `@agentage/extension` ~0.25.7.

## 0.8.4

- The daemon child receives `AGENTAGE_CORE_URL` from the host environment.
