# @agentage/apphost in detail

The short form is the [package README](../packages/apphost/README.md). Paths are relative to
`packages/apphost/`.

It builds on the extension kit `@agentage/extension`, a peer dependency (`~<kit minor>.<patch>`): the child entry, the host document schema and the combine function. Install it beside a kit of that minor. The kit does not import this package.

## The cloud entry

The bin `agentage-apphost-cloud` runs a cloud app host. It reads `installation.json` and `upstreams.json` of the host. [installation.md](installation.md) lists every key of `installation.json` and the rules across keys. The file names the program on one line:

```json
{
  "host": "platform",
  "program": { "version": "0.4.0" },
  "shell": { "package": "@agentage/shell-dashboard" },
  "extensions": [{ "id": "fixture", "version": "0.2.19", "expose": { "api": "public" } }]
}
```

- `program.version` must be the version of this program, or the start is refused.
- `shell` names a package only: `@agentage/shell-dashboard` (the default, also for the local daemon) or `@agentage/shell-docs`.
  - The program carries both, serves the shell version it carries and reports that version in the host document. A name the program does not carry is refused with the carried names.
  - The optional key `shell.preferences` is the path of the preferences api on this host, such as `"/api/platform/preferences"`. The host sends it as `preferences` in `/shell/session` of a signed-in user, and the shell reads and writes there.
  - With no key, `/shell/session` has no `preferences`, and the shell uses `/api/platform/preferences`.
  - The path is `/api/<id>/<name>`: lowercase letters, digits, `-` and `_`, up to 128 characters. A scheme, a host, a dot, a query and a last slash are refused. The id is a remote, or a row with `expose.api: "public"`.
  - The optional key `shell.hosts` lists the hosts that an admin switches between, such as `["platform", "admin"]`: 2 to 8 host names, each one once, this host included.
  - The host sends the list as `hosts` in `/shell/session` of a cookie session with the auth role `admin`. Anyone else gets no `hosts`. With no key nobody gets it, and the shell shows no switch.
  - The optional key `shell.providers` lists the sign-in providers of the signed-out page: `github`, `google` and `microsoft`, each one once, in the order of the buttons.
  - The host sends them as `providers` in `/shell/session` of a signed-out visitor: `[{ "id", "href" }]`, where `href` is the link of the sign-in service that starts that provider. With no key, or with no `AGENTAGE_ISSUER`, there is no `providers`.
  - A program before one of these keys refuses the file. Set the key together with `program.version`, or after it.
  - A host with a shell and an app row with `expose.app: "public"` serves the shell page at `/{id}/*` to a signed-out visitor.
- `primary` names the primary extension of the host. A host with a shell names at most one: the shell shows its app at `/` and `/<page>`, and its api part answers the files at `/` with the path kept. A root route of that api part (`ctx.rootRoute`, [parts.md](parts.md)) serves them. A host with no primary routes as before, and the local daemon takes no `primary`.

The router reads the discovery document of each row every 5 s, with a read time of 3 s. A row that answered before is down only after 2 reads in a row with no answer: one slow read keeps its last document. While a row is still running, an upstream that does not answer gets 502 `BAD_GATEWAY`.

A document of another version than `installation.json`, or of another build than an upstream of its row with the same version, is served for up to 60 s. The time starts at the first mismatch of that upstream, and only a document that matches resets it. In that time the host document shows the served version.

After the 60 s the document is refused. A document of another id or with a broken schema is refused at once.

The router writes one request line per call as extension `host`, part `router`. Its `/.well-known/` reads are sampled ([parts.md](parts.md#logs-and-spans)). Its route names the id of the matched row (`/api/{id}/*` with the real id, also on a 503 of a starting row); a path of no row is `(unmatched)`.

It sends its `agcid` upstream, so the upstream rows carry the same id. Env: `AGENTAGE_URL` is required; `AGENTAGE_CORE_URL` is optional and read only for remote api rows (a value that is set must still be an https origin).

The route of the line is `/api/{id}/*`, `/mcp/{id}/*` or `/agent/{id}/*` for an id of a row. A path of a pages host that no row of `/api`, `/mcp` or `/app` takes has the route `/*`, and its `/.well-known/` names have `/.well-known/*`.

`(unmatched)` is the route of every request that no row and no route answers: an `/api`, `/mcp` or `/app` path whose id is of no row (a caller id never reaches the line), and any other path on a host with no pages row.

A file of the primary (a path of no other row whose last segment has a dot) has the route `/api/{id}/*` of the primary row; a page of it has `(unmatched)`, like every shell page on a host with no pages row.

A GET or HEAD of a page path of a shell host gets the shell page for an Accept that names `text/html`. A loose Accept (`*/*`, none, or HEAD from a tool) gets it too, at a known page path that names no file.

An unknown path then stays the JSON 404, except on a host with a primary extension, where every name of no row is a page of the primary. An Accept of only `application/json` is never a page. HEAD answers the status and headers of GET with no body.

A row whose manifest has `agentage.app.pages` (even an empty list) has a closed set of pages: the app root, each `path` of `agentage.app.nav` and each `pages` entry (`/a/*` allows every path below `a/`, not `a`).

For a path of that row outside the set, the host answers the same shell page with status 404 (the docs shell draws "Not found"; the dashboard shell has no such rule), for GET and HEAD and any Accept, with the same headers. The path is not echoed. A trailing slash and the query do not change the answer.

Api routes, `/app/*`, `/shell/*` and the files of the app (`/llms.txt`, `.md` mirrors, `robots.txt`, `sitemap.xml`) answer before the page rule and are not page paths. A row with no `pages` key keeps every path as a page.

### Agent paths (`/agent/{id}`)

The router forwards `/agent/{id}` and every path below it to the public api part of `{id}`, with the method, the path, the query and the body as sent. The part answers the run paths of [daemon.md](daemon.md#agent-runs).

- The credential, the page check of a cookie and each refusal are those of `/api/{id}/*`, the two token passes included. A request with no credential goes on with none, and the part decides.
- An event stream passes as it comes, with no answer timeout. A client that leaves closes the request to the part.
- An id of no row and a row with no public api part have no agent paths: the host answers them as any other unknown path, on most hosts with the 404 `NOT_FOUND`. A remote row has no agent paths here.

### The runs of the host (`/agent/_runs`)

`GET /agent/_runs` gives the runs of the caller in every extension that lists `agents` in the host document and has a public api part. The rows, the query and `meta` are those of [daemon.md](daemon.md#agent-runs), newest first.

- The host asks each extension for `GET /agent/{id}/_runs` with the credential rules of `/agent/{id}`, and merges the answers.
- An extension that fails, refuses the token with a 401 or gives no answer in 2 seconds is left out, and `meta.failed` lists its id. `total` does not count its runs. When there is a next page, it asks the extension again from the same place, so its runs come then and none comes twice. After the last page they come only on a new request.
- An extension that the caller may not read is left out with no name. When every extension refuses the caller, the answer is the 403, or the 401 when one of them gave a 401.
- A request with no token is a 401 with `WWW-Authenticate`. A host with no agents gives an empty list.
- `nextCursor` holds one place for each extension, so it is longer than that of one extension (8192 characters at most).

### Access by role (`access`)

The optional key `access` keeps a host for one auth role. Example: `"access": { "role": "admin", "else": "https://example.com/" }`.

- The host refuses to start when `access` is set and `AGENTAGE_ISSUER` is not set: with no sign-in service it could not see a role.
- `role` is `admin`, the only value for now. `else` is an absolute https URL. Any other value, an extra key, or an `else` on this host refuses the start. `--check` refuses the same values but the loop.
- The host reads the role from the auth session of the cookie. It uses the cached identity read of `/shell/session`, so a request costs no extra auth call.
- A role change shows within the cache time of a signed-in read (up to 270 s).
- A bearer never carries a role here. On a host with `access`, a PAT, a desktop bearer or git Basic gets the 403 envelope.
- Every cloud host with a sign-in service (`AGENTAGE_ISSUER`) serves `POST /shell/sign-out`, also with no `shell` key. `/shell/session` of a cookie session names it as `signOut`. A page of the host sends the POST from its own origin; a page of another origin gets 403. `/shell/events` needs the `shell` key.
- On every cloud host, `/shell/session` of a cookie session names the user's own auth role as `user.role` (no key when the user has none, and never for a bearer). It is not an authorization input of the browser: `access` stays the gate.

| Visitor                            | Page (GET or HEAD, Accept names `text/html`) | `/shell/session`                     | Any other route (api, mcp, `/shell/events`, app files) |
| ---------------------------------- | -------------------------------------------- | ------------------------------------ | ------------------------------------------------------ |
| Signed out                         | as today: the shell page and its sign-in     | as today: `user: null` and `signIn`  | as today                                               |
| Signed in, another role or no role | 302 to `else`                                | 403 `FORBIDDEN`                      | 403 `FORBIDDEN`                                        |
| Signed in, the role                | as today                                     | as today, `user.role` names the role | as today                                               |
| Bearer or Basic                    | 403 `FORBIDDEN`                              | 403 `FORBIDDEN`                      | 403 `FORBIDDEN`                                        |
| Auth cannot answer                 | 503 `UNAVAILABLE`                            | 503 `UNAVAILABLE`                    | 503 `UNAVAILABLE`                                      |

`/health`, the host and router documents, the record routes, the auth metadata mirror and `POST /shell/sign-out` stay open to all. A 403 or 302 of the gate has `Cache-Control: no-store`. The shell reads a 403 session as no session, so it never shows a signed-in frame. A host with no `access` key answers as before.

### The plain admin token (`"admin": true`)

A row of a host with `access.role` `admin` may carry `"admin": true`. For that row, a cookie session gets auth's plain `admin` token instead of `<id>:admin`. The extension accepts it on its `admin` routes only ([build-an-extension.md](build-an-extension.md) "The plain admin scope").

- The plain token opens only `admin` routes. On a flagged row a cookie session gets 403 on `read`, `write` and `optional` routes and on `admin: 'own'` routes. Flag only a row whose routes for the admin are `admin` routes.
- The start and `--check` refuse the flag on a host whose `access.role` is not `admin`. The start also refuses it without `AGENTAGE_EXCHANGE_ALL=1` and `AGENTAGE_ROUTER_KEY_FILE`.
- The router asks `{ "extension": "<id>", "access": "admin", "wide": true }` with the router key. It asks only this level: a refusal never falls back to `write`.
- An answer whose token scope is not exactly `admin` is a refusal (403, kept 240 s). So an auth that ignores `wide` never gives the row an `<id>:admin` token.
- A PAT, a session JWT, an OAuth bearer and every row without the flag are exchanged as before.
- The cache key holds the level, so the plain token of one row never reaches another row.

### Keys for ids and addresses beyond one row

Four optional keys work together: `remotes`, `accepts`, `gateway` and `aliases`. With none of them, the host answers as if they did not exist.

| Key       | On which host                    | What it adds                                         |
| --------- | -------------------------------- | ---------------------------------------------------- |
| `remotes` | The host that sends              | `/api/{id}/*` of an id that runs on another host     |
| `accepts` | The host that receives           | The pass for the exchange tokens of the ids it names |
| `gateway` | The host that clients call       | `/mcp`, one MCP server for the tools of many ids     |
| `aliases` | The host that serves `/mcp/{id}` | One more public address of `/mcp/{id}`               |

- The limits and the rules of each key are in [installation.md](installation.md). The start and `--check` refuse a file that breaks a rule. What only the start refuses is named below.
- An older program refuses a key it does not know, and a `program.version` that is not its own. Release the program first, then write `program.version` and the key in one change.

### Remote rows (`remotes`)

`"remotes": [{ "id": "platform", "origin": "{core}" }]` lists ids whose api runs on another host. The router forwards `/api/{id}/*` of such an id to that host with the same path and query. The browser calls only its own host. When `gateway` names the id, its tools are at `/mcp` too (below).

- A remote row runs nothing here: it is no row of the host document, and `/mcp/{id}`, `/app/{id}/*` and `/files/{id}` of it stay a 404.
- `origin` names the host of the row. It is never an address, because the token of a user goes there.
  - `{core}` is `AGENTAGE_CORE_URL`.
  - `{<host>}`, for example `{catalog}`, is `AGENTAGE_CORE_URL` with the first label of its host name replaced. With core at `https://core.example.com` it is `https://catalog.example.com`.
  - The site is each label after the first. Do not put core directly under a shared suffix such as `github.io`: its other names belong to other people.
- The start refuses the key with no `AGENTAGE_CORE_URL`, and a row whose host is this host (`AGENTAGE_URL`). It also refuses `{<host>}` when `AGENTAGE_CORE_URL` is an IP address, `localhost`, or a name with fewer than three labels.
- The other host has the id as a row, not as a remote of its own. No check finds two hosts that forward one id to each other.
- The credential follows the exchange-all rules on every host, also with the exchange off: a session cookie (on a page of this host only: a foreign page is a 403), a session JWT, a PAT or an OAuth bearer becomes auth's 5 minute token of that id (`Bearer aga_<xt>`).
  - A cookie asks `admin`, then `write`. No credential goes with none, and the other host decides (a public route). A refusal answers as on a local row. With the exchange on, the other host passes that token only when its `accepts` key names the id (below).
- Sent to the other host: the token, the body, `accept`, `content-type`, `if-match`, `if-none-match`, `cache-control`, the router's `agcid` and `x-agentage-cli-version` in its short form (such as `1.2.3`). Nothing else: no cookie, no `Origin`, no client address, no other `x-agentage-*` header.
- Answered: the status and body of that host as sent (the error envelope with its `agcid` too) and the headers `content-type`, `etag`, `last-modified`, `cache-control`, `retry-after`, `ratelimit`, `ratelimit-policy`, `www-authenticate`, `vary`, `deprecation` and `sunset`. No `set-cookie`, no `location`.
- Limits: a body over 1 MB is a 413 before the other host is called. That host gets 10 s for the whole answer; the answer has no size cap. No answer is a 503 with `Retry-After: 5` that names the host. A redirect (3xx but 304) is never followed: it is a 502.

### Accepted exchange tokens (`accepts`)

`"accepts": ["platform", "market", "cloud"]` on the receiving host (here core) grants the exchange token pass for these ids: the token another host's remote row or `/mcp` forwards, on `/api/{id}/*` and `/mcp/{id}`. The default is closed: with no key or an empty list, every `xt_` token but the plain admin pass is a 401 with no call to auth, as before.

- The start refuses the key without `AGENTAGE_EXCHANGE_ALL=1` or without a sign-in service (`AGENTAGE_ISSUER`).
- A receiving host with the exchange off needs no `accepts`: an `aga_` token passes as sent there, and the part verifies it.
- The threat it stops: an exchange token that leaked from a part (any host that runs the same id, for example a test host) replayed on the receiving host for its last 300 s. Only the ids in `accepts` take it, and never an actor token, which auth mints for a worker that runs untrusted code and is for the data service only.

### One MCP endpoint for many ids (`gateway`)

`"gateway": { "enabled": true, "sources": ["memory"] }` turns on `/mcp`: one MCP server with the tools of every source. With no key, or with `enabled: false`, `/mcp` is a 404. `/mcp/{id}` does not change.

- A source is a row or a remote of the host. A row needs a public `mcp` part, else it is left out.
- With `enabled: true`, the start refuses the key without a sign-in service (`AGENTAGE_ISSUER`). On a host with `access`, a bearer gets the 403 of that key on `/mcp` too.
- The router calls a remote at the origin of its row + `/mcp/{id}`, with the same token, limits and headers as a row. When that host has the exchange on, its `accepts` key must name the id. Else it answers 401 and the source is left out.
- `POST` needs an `Authorization` header; a cookie is no credential here. None, or one that auth refuses, is a 401. Its `WWW-Authenticate` names `/.well-known/oauth-protected-resource/mcp`, which the router serves.
  - With `"view": "mcps"` that document names the scopes `mcps:read`, `mcps:write` and `offline_access`. The sign-in service must give these to an OAuth client, else it refuses the sign-in. With another `view`, or none, the document names no scopes.
  - The 401 names no scope, so a client asks the scopes of the document.
- Each source gets only auth's 5 minute token of its own id, never the credential of the client. The router builds the headers to a source from zero.
- `tools/list` merges the lists of the sources. A source that auth refuses for this caller, or that does not answer in 30 s, is left out. When no source answers, the list is an error.
  - The router keeps a failed read for its caller for 5 s, so a silent source does not make each list take 30 s. A call to that source is still sent.
  - When a rate limit takes the token of a source away, the answer is a 429 `RATE_LIMITED` with `Retry-After`, never a shorter list. In a batch with a `tools/call` it is an error of the list alone.
  - One request to `/mcp` counts one hit of the limit of its client address, for any number of sources.
- `initialize` and `server/discover` give the instructions of the sources that are on for the caller, each under a `# <id>` line, in the order of the ids.
  - The router reads them with an `initialize` to each source (3 s at most) and keeps them as it keeps a list, but never a failed read. A source with none, or with no answer, adds nothing.
  - The limit is 8,000 characters in total. A source that goes over it is left out whole, with a warn line `mcp instructions left out`.
- Each source gives only the tools that the token may call ([parts.md](parts.md) "Write the parts"), so a read token sees no write tool.
- The router keeps the list of one source for one caller for at most 30 s. The key has the hash of the credential. No other caller gets that list. All kept lists are at most 32 MB as JSON: the oldest ones go first. The kept instructions and the kept views have the same limit each.
- `view` names a row with a public `api` part that decides what a caller sees. The router asks `GET /api/{view}/gateway/view` with auth's token of that row for the caller. The body is `{ "success": true, "data": { "sources": { "<id>": { "on": true, "hiddenTools": ["<tool>"] } } } }`.
  - An id that is absent or off is not listed. An id that is on is served also when `sources` does not name it, if it is a row or a remote of the host. Auth still decides who gets a token of it.
  - A hidden tool is not listed, and a call to it answers as an unknown tool.
  - The limits are 3 s, 64 ids, 512 hidden tools for one id and 256 KB. The router keeps a view for its caller for at most 30 s.
  - A read that fails, or an answer of another shape, is a warn line `mcp view not read`. The router then uses the last good view of that caller, which has no age limit, and asks again after 5 s. When auth gave no token for the read, it asks at the next request.
  - With no good view, no `tools/call` is sent. The result is an `isError` with `<id> is not available now. The call was not sent.` An id that is no row and no remote is an unknown tool.
  - With no good view, `tools/list` still has `sources` with all tools, also the ones that the caller turned off. When a rate limit stopped the read, it is a 429.
  - A credential that auth refuses for the `view` row gets `sources` with all tools, and its calls run: its own rights decide.
- `tools/call` goes to the source of the tool, one time, with a limit of 120 s and an answer of at most 4 MB. A failure is a result with `isError`.
  - A call does not read or wait for the list of the source. The `view` decides which tools are off.
  - When auth gives no token now, the source is nowhere, or there is no good view, the call is not sent and the result says so.
  - A call to a tool that the source left off the list goes to the source too, which refuses it or answers that it is unknown.
  - When the source refuses the token for its scope, the result names it: `This token cannot call memory_write: it needs memory:write.`
- A body over 1 MB is a 413. A batch with more than 8 calls, or with two requests of one id, is a 400. All three are JSON-RPC errors, as at `/mcp/{id}`. Wrong `params` are a -32602 with the name of the method only.
- Log: one event `mcp.gateway.call` per call, with the tool, the subject, the source, the outcome, the duration and the sizes. It has no arguments and no token.

### Another address of an MCP part (`aliases`)

`"aliases": [{ "origin": "https://old.example.com", "path": "/mcp", "to": "/mcp/probe" }]` makes another public address of `/mcp/{id}` a complete OAuth resource. An MCP client refuses a resource document that names another address than the one it called (RFC 9728).

- A request came through an alias when its `X-Forwarded-Host` equals the host of a configured `origin`. The header is only compared: every URL in an answer comes from the key.
- Each 401 of such a request on `to`, or on a path under it, names `<origin>/.well-known/oauth-protected-resource<path>`. This is so for a refusal of the router and for one of the part. A 403 does not change.
- `GET /.well-known/oauth-protected-resource<path>` of such a request is the document of the part with `resource` set to `<origin><path>`. A part that is not public is a 404, and one that does not answer is a 503.
- A request without that header, or with another value, is answered as with no key.
- The edge needs two rows for the alias host: `path` rewritten to `to`, and the document path with no rewrite. Both send the `Host` of this host and the alias host as `X-Forwarded-Host`.
- The start refuses the origin of this host.

## Exchange of every credential (`AGENTAGE_EXCHANGE_ALL`)

`AGENTAGE_EXCHANGE_ALL=1` turns it on; unset or `0` keeps today's rules (only a session cookie or a desktop bearer on `/api/{id}/*` is exchanged, a PAT and git Basic pass as sent). Any other value refuses the start. With it on, the router forwards to a part only `Authorization: Bearer aga_<xt>`: auth's 5 minute token (`jti` `xt_`) of that one id, from `POST /account/extension-token`.

- Paths: `/api/{id}/*`, `/agent/{id}/*` and `/files/{id}/*` (api), `/mcp/{id}` and `/connector/{id}` (mcp). Inputs: the session cookie (on `/api` and `/agent` only), a session JWT, a JWT PAT, an opaque Memory PAT, an OAuth bearer, git Basic (the password). `/app/{id}/*`, the site, `/.well-known/*` and the records get no cookie and no Authorization.
- A sent `Authorization` is the credential. One the router cannot read, or an `aga_` token with an `xt_` `jti` (a replayed exchange token, also as a git password), is a 401 without a call to auth, except the two passes below.
- Plain admin pass: on `/api/{id}/*` of a host with sign-in, a `Bearer` token with an `xt_` `jti` and the `scope` claim exactly `admin` goes to the part as sent, with no call to auth.
  - It is the token an extension of the admin host forwards ([build-an-extension.md](build-an-extension.md) "The plain admin scope").
  - The router reads only these two claims and does not check the signature, the issuer or the time: the part verifies all of them. The same token on `/mcp`, `/files` or as a git password stays a 401.
  - An actor token (`via: "actor"` or an `act` claim) never passes.
- Exchange token pass: only for an id in the installation key `accepts` ("Accepted exchange tokens" above).
  - On `/api/{id}/*` and `/mcp/{id}` of a host with sign-in, a `Bearer aga_` token with an `xt_` `jti` whose `scope` claim is exactly `{id}:read`, `{id}:write` or `{id}:admin` goes to the part as sent, with no call to auth.
  - An actor token (`via: "actor"` or an `act` claim) never passes.
  - The router decodes the payload but does not verify it: an unverified claim only refuses, and the part checks the signature, issuer, audience, time, revoked list and scope.
  - With no `accepts` key, every other id, `/files`, `/connector` and a git password: 401 as before.
- The access asked: a session cookie asks `admin`, then `write` (today's rule); a session JWT on `/api` asks `admin`, then the default. Every other input sends no `access`, so auth gives the verb it holds (a read-only PAT gets `read`). Off `/api`, admin is never asked.
- A refusal is never sent on anonymous: auth 401 is a 401 with the part's own challenge (`Bearer resource_metadata="{AGENTAGE_URL}/.well-known/oauth-protected-resource"`, plus `/mcp/{id}` or `/connector/{id}` on those paths, `Basic realm="agentage"` on `/files`); 403 or 400 is a 403; 429 is a 429 with auth's `Retry-After`; 5xx or no answer is a 503.
  - The answer carries the part's CORS (`*`, `WWW-Authenticate` exposed). A request with no credential goes on with none, and the part decides. A host with no `AGENTAGE_ISSUER` drops a cookie and refuses any sent credential with 401.
- Cache: keyed by the SHA-256 of the credential (for a cookie, of the session token value), the id and the access; at most 5000 entries, least recently used out first, ended entries dropped.
  - A token is reused only while 120 s or more are left (`EXCHANGE_ALL_EARLY_MS`), so a handler has at least 90 s for its data calls. Parallel requests of one key share one call to auth.
  - A token is never reused after the `exp` of a JWT credential. The router has no clock margin.
  - A token made with less than 120 s left (an input near its own end) is not reused. A refusal is kept 30 s (401) or 240 s (403).
- Service ingest: a row may carry `serviceIngest`, a list of api paths below `/api/{id}` (for example `["/events"]`, at most 4).
  - A `POST` to one of them with a Bearer token whose subject starts with `svc_` (not an `xt_` token) passes as sent, with no exchange, because auth refuses a service token.
  - The router does not verify it: the extension does, as with the exchange off. Every other path, method or credential of the row is exchanged as above.
- Revoke: the router reads auth's public revoked list (`{AGENTAGE_ISSUER}/.well-known/agentage-revoked`) at start and every 30 s, with this flag on or off.
  - A credential whose `jti` is on the list gets the 401 of a refused credential on every path where the router swaps it, `/mcp` too. Its kept tokens are dropped. This also covers a `public` tool, whose part checks no token.
  - The router reads the `jti` from the unverified token: it only refuses. A session cookie is not checked against the list.
  - A list that cannot be read is a warn line `revoked list not read`. The router serves reads and writes on with the last good list. A used token then holds for at most 180 s (the reuse span), and the part refuses a write when its own list is stale.
  - The part checks too: auth signs the PAT's id into the token (claim `pat`), so the part refuses it within 60 s.
  - An opaque Memory PAT has no such id: it passes the router for at most 180 s and its last token ends at most 300 s after the revoke.
- Rate: each active credential and id costs one exchange per 180 s, a cookie user also one admin probe per 240 s. Auth allows 3000 exchanges per 15 minutes per router address; that is about 600 active PAT or MCP credentials, or about 340 active browser users, per host. The router's own limit is 30 misses a minute per client address.
- Limits of the router (flag on): a client address is the whole /64 for IPv6; a port or brackets are dropped. The client address is the last `X-Forwarded-For` entry, so the edge must append it; a client cannot forge it.
  - A cookie is read as one session token cookie only (`__Secure-better-auth.session_token`, then `__Host-`, then the plain name); other cookies never change the cache key and never go to auth.
  - The value is read as auth reads it (quotes off, percent-decoded once), so every spelling of one token is one key and one call. A value that cannot be decoded is no credential.
- Refusals: an address counts the exchanges of unknown credentials in flight plus the ones auth refused as signed out (401) in the last minute.
  - At 5 or more, a credential that auth accepted in the last 24 hours (a hash, at most 20 000 kept) still goes to auth, so a NAT neighbour cannot lock out a valid user.
  - A credential not known gets 1 call per 10 seconds per address; the others get a 429 with `Retry-After` and no call to auth. A cached credential always works. The hard cap stays 30 calls to auth a minute per address.
  - Both maps keep at most 5000 addresses and drop the oldest first.
- Budget: the router counts its own calls to auth per 15 minutes against `AGENTAGE_EXCHANGE_BUDGET` (default 3000, the limit of auth).
  - Each router replica counts alone, so set the value to the limit of auth divided by the number of replicas.
  - Above 80 percent of it, an address with a refusal gets only the trickle for unknown credentials; at 100 percent no new miss is served, and only cached tokens work.
- Router key: with `AGENTAGE_ROUTER_KEY_FILE` set, the router sends the header `x-agentage-router-key` on every exchange call (`POST /account/extension-token`) to its own auth origin, and nowhere else.
  - Auth counts a call with a known key in a larger bucket for this router (30 000 per 15 minutes) instead of the shared per-address bucket (3000). The file holds 64 lower-case hex characters and one optional trailing newline.
  - A set variable with a missing, unreadable or malformed file refuses the start; the message names the file and the fault and never the content. With the variable unset, no header is sent.
  - The router removes every client `x-agentage-*` header (except the short cli version) from each request it forwards to a part, so a client cannot pass a key through the router. The key is never in a log line or an error message.
  - The router does not change its own budget: with a key, the estate sets `AGENTAGE_EXCHANGE_BUDGET` to the auth allowance divided by the number of replicas (30 000 divided by 3 is 10 000).
- Rotation of the router key: auth accepts two hashes in `EXCHANGE_ROUTER_KEY_HASHES` during a rotation. Add the hash of the new key to auth, mount the new key file, restart the routers, then remove the old hash from auth.
- Answers of auth: a token that is not `aga_` and three JWT parts is a 503 and nothing goes on. Every call to auth refuses a redirect and answers 503. This holds with the flag off too.
- Log: one info line `router exchange` per token auth makes, with `input` (`cookie`, `session-jwt`, `bearer`, `pat`, `basic`), `extension` and the token's `jti`; never a credential or token value.

## Coded static text

A cloud host codes static text for a client whose `Accept-Encoding` takes `br` or `gzip` (`br` first). The local daemon does not.

- Coded: the files of the shell (`/shell/*`), the shell page, and the files of an app part (`/app/{id}/*`). Only JavaScript, CSS, HTML, JSON, plain text, Markdown and SVG of 1 KB to 8 MB.
- Never coded: api and mcp answers, `/shell/session`, `/shell/events`, the site of a pages row and the files of the primary. They can carry user data or stream.
- A coded answer has its own `ETag` (the plain one with `-br` or `-gzip` added), its own `Content-Length`, `Vary: Accept-Encoding` and no `Accept-Ranges`. A plain answer of the same paths also has the `Vary`.
- A request with `Range` gets the plain form. HEAD gets the headers of GET. An upstream answer that is coded already, or has `Cache-Control: no-transform`, goes on as sent.
- An app file goes upstream with `Accept-Encoding: identity`, and a coded name in `If-None-Match` goes as the plain name, so the upstream still answers 304.
- Each coded form is made once (brotli quality 9, gzip level 9) and kept by path and `ETag`, at most 32 MB for each host, least recently used out first.

## Server-Timing

A cloud host adds `Server-Timing` to each answer of a part or of a remote host that it forwards: `exchange;dur=12.3;desc=hit` and `upstream;dur=40.1`.

- `exchange` is the wait for the token of the part. `hit` means the token came from the store of the router; `miss` means auth was asked for at least one level.
- `upstream` is the wait from the forward until the answer headers of the part, or of the other host for a remote row.
- A request with no credential has no `exchange` mark. A refusal, a 502 and a 503 of the router have no header.
- The values are durations and `hit` or `miss` only: no id, host, token or error text. The value of an upstream comes first.

## Security headers

The cloud router and the daemon send the same set, from `helmet` with the values of the edge, so a header the edge also sets never has two values. The values:

| Header                              | Value                             |
| ----------------------------------- | --------------------------------- |
| `Cross-Origin-Opener-Policy`        | `same-origin`                     |
| `Cross-Origin-Resource-Policy`      | `same-origin`                     |
| `Origin-Agent-Cluster`              | `?1`                              |
| `Referrer-Policy`                   | `strict-origin-when-cross-origin` |
| `Strict-Transport-Security`         | `max-age=31536000`                |
| `X-Content-Type-Options`            | `nosniff`                         |
| `X-DNS-Prefetch-Control`            | `off`                             |
| `X-Download-Options`                | `noopen`                          |
| `X-Frame-Options`                   | `DENY`                            |
| `X-Permitted-Cross-Domain-Policies` | `none`                            |
| `X-XSS-Protection`                  | `0`                               |

- `Strict-Transport-Security` is sent only when `AGENTAGE_URL` starts with `https:`. The daemon (loopback http) never sends it.
- There is no `Content-Security-Policy` header from the program (`contentSecurityPolicy: false`). The shell page carries its own policy in a meta tag, and a proxied answer keeps the policy of its upstream.
- On a proxied answer the upstream value of a header replaces the program value, so there is one value per name.
- `Cross-Origin-Resource-Policy: same-origin` stops a page on another origin from showing an image that the router serves. A public site that wants hot-linked images must send its own value.

`agentage-apphost-cloud --check DIR` runs the checks of the start on `DIR/installation.json` and `DIR/upstreams.json`. It also refuses a `host` that is not the folder name. It needs no env and never listens. It prints one line for each refusal and exits 0 or 1. The files in `fixtures/check/` show the form.
