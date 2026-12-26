# Write the parts

To build one extension from start to green, start at [Build an extension](build-an-extension.md).

Each part of an extension package exports only `create(ctx)`. [ctx.md](ctx.md) lists each member of the `ctx`. The kit owns servers, ports,
`/health`, discovery, the envelope, the store connection, the scheduler and argument parsing. The
envelope is the kit's standard JSON answer shape: `{ success, data, meta? }` or `{ success: false, error }`.
A part imports only its own folder and `src/lib/`, the code that parts share; its image carries
`dist/{part}` and `dist/lib`. `create` removes a `src/lib` file that no kept part imports.

```ts
// src/api/index.ts: routes mounted at /api/{id}/. Declare them with route() and return nothing.
export function create({ route, store }: ApiContext) {
  route('get', '/count', { summary: 'Count rows', output }, async () => {
    /* store.query(...) */
  });
}
// An api part returns a router or calls route(), never both: the kit refuses a part that does both.
// src/mcp/index.ts: tools served as {id}_{name} on POST /mcp (SDK v2, stateless)
export function create(ctx: McpContext) {
  ctx.tool(
    'echo',
    { description, input: z.object({ msg: z.string() }), output: z.object({ msg: z.string() }) },
    async ({ msg }, caller) => ({ msg: `pong ${msg}` })
  );
  // scope: public, read (when left out), write or admin. tools/list with a token of this extension
  // has only the tools that the token may call; an open list with no such token has every tool.
  // Optional: title, annotations (hints) and output; instructions as a text or per caller.
  // The text is the JSON of the output; toolResult(markdown, { structured }) sends own text,
  // toolResult(text, { isError: true }) a tool error of that text only.
  ctx.instructions((caller) => `Notes of ${caller?.sub ?? 'nobody'}`);
  // The connector profile at /connector/{id}: tools listed by their own name (search, fetch).
  ctx.connector('search', { description, input, output }, async ({ query }, caller) => ({
    ids: [],
  }));
}
// The api part may also serve its files as git smart-HTTP at /files/{id}/* (raw body; Basic
// password = token). Only a clone or fetch reads ({id}:read); all else needs {id}:write. A dot
// segment is a 400. owner runs on every request (false = 403); a push over maxPushBytes is a 413.
// ctx.files((req, res) => { /* git http-backend */ }, { owner: (req: Request, caller) => true, maxPushBytes });
// src/api/index.ts with ctx.route: a non-JSON answer declares its media type and returns download()
ctx.route('get', '/export', { summary: 'Export', produces: 'application/zip' }, () =>
  download(zipStream, { filename: 'memories.zip' })
);
// raw: true skips the body parser: req.rawBody is the exact bytes (1 MB at most, else 413; a gzip or deflate body is refused with 400, as the signature covers the wire bytes). post, put, patch; no input.
// verifySignature checks a GitHub style header (HMAC SHA-256, hex, constant time) and returns false on any bad value.
ctx.route('post', '/webhook', { summary: 'Webhook', scope: 'public', raw: true }, (req) => {
  const signature = req.header('x-hub-signature-256');
  if (!verifySignature({ secret, rawBody: req.rawBody, signature }))
    throw fail('UNAUTHORIZED', 'Bad signature');
  return { event: JSON.parse(req.rawBody.toString('utf8')) };
});
// /caller is the kit's route (the caller's sub and own scopes, docs/part-image.md): ctx.route refuses it
// bare: true answers the body with no envelope (errors keep it); with etag a GET answers 304
ctx.route('get', '/sync', { summary: 'Sync', bare: true, etag: true, output }, () =>
  reply(body, { etag: '"v1"' })
);
// A root route: one exact path at / of the container, GET and HEAD only, no envelope.
// A first segment the kit owns (api, mcp, app, shell, host, health, files, connector,
// .well-known) is refused; a host with a primary extension forwards these paths here.
ctx.rootRoute('/llms.txt', { summary: 'LLM index', produces: 'text/plain' }, () =>
  download(llmsText)
);
// src/worker/index.ts: five-field cron, never twice at once, every run saved with its log
export function create({ schedule, store, log }: WorkerContext) {
  schedule(
    'tick',
    '* * * * *',
    async () => {
      /* ... */
    },
    { timeout: '30s' }
  );
}
// src/cli/index.ts: one handler per command in agentage.commands
export function create({ out, args }: CliContext) {
  return { ping: async () => (out.log('pong'), 0) };
}
// src/pages/index.ts: path -> text or bytes, typed by the path's extension
export const create = (ctx: PagesContext): PagesSite => ({ '/': versionPage(ctx) });
```

`tokenIdOf(caller)` returns the token id (jti) of a verified bearer caller, in a tool handler and in a route handler alike, and `undefined` for a caller with none (null, a token with no jti, a test caller). It never returns the token, and the id cannot be set from outside the kit.

For an exchange token that auth made from a personal token (`jti` `xt_`, `via` `pat`, the signed claim `pat`), it is the id of the personal token, and a revoke of that token refuses the exchange token too.

`tokenSourcesOf(caller)` returns the signed claim `sources` of the same token: the ids of the sources that it opens. It works wherever `tokenIdOf` works, and it reads only the token of this request.

| Result      | The token                                                                            |
| ----------- | ------------------------------------------------------------------------------------ |
| `undefined` | has no claim: all sources. Also a sign-in, a local user, a test caller, no caller    |
| `[]`        | opens no source. A claim that is not a list of strings counts as this, and is no 401 |
| a list      | opens only these sources                                                             |

Pass the caller as the kit gave it. A copy (`{ ...caller }`) and a `null` caller give `undefined` too. So check that `tokenIdOf(caller)` gives an id before you read `undefined` as "all sources". The kit does not refuse a call by this list: the part decides.

A root route answers an exact path at `/` of the container, GET and HEAD only, with the body as it is:

- The path is exact and literal: lowercase letters, digits, `.`, `-`, `_` and `~` in each
  segment, no `{param}`, no pattern character (Express reads `:name` and `*` as one). A POST on
  it is a 404.
- A first segment the kit owns (`api`, `mcp`, `app`, `ui`, `shell`, `host`, `health`, `files`,
  `connector`, `git`, `.well-known`) is refused. So is a path registered twice.
- The route declares its media type in `produces` and answers `download(...)`, like a route
  that declares `produces`. A text answer carries `; charset=utf-8`. Root routes stay out of
  `openapi.json` and take no token: they are documents a host forwards with no credential.
- A cloud host with a primary extension forwards the file paths at `/` to the api part of the
  primary row with the path kept (`cloud-parts.ts` in `packages/apphost`). An undeclared path
  there is a 404 envelope. A site of many slugs registers one literal path per slug.

The pages part maps each path to a page:

- A value is text or bytes. Its content type comes from the path's extension. A path with no
  extension is HTML. An unknown extension is served as `application/octet-stream`.
- `siteFromDir(dir, { origin: ctx.extension.origin })` serves a static export instead of a map.
- A `{ redirect: url }` value answers 308.
- A key that ends in `/*` covers every path under it. The rest of the path and the query are added
  to the target URL.
- A redirect target is an http(s) URL with a path and no query. Under a `/*` key it ends in `/`.
- `"analytics": "ga4"` in the manifest opens the policy for Google Analytics 4 ("Analytics" below).
- Every page and file answers `no-cache` with an `ETag`. A file under `/_next/static/` has a content hash
  in its name, so it answers `public, max-age=31536000, immutable`.
- Any other path answers status 404 with a not-found page, `no-store` and `noindex`, with no work in the extension.
  A site ships its own page as the key `/404` (a static export's `404.html` or `404/index.html`); else the kit's
  page says "Page not found" and links to `/`. `/404` and `/404.html` answer 404 too.

### Analytics

The security policy of a pages or api part allows no analytics provider. The manifest key `analytics` names a preset:

```json
"agentage": { "id": "site", "parts": { "pages": true }, "analytics": "ga4" }
```

- `ga4` adds the sources of Google Analytics 4 without its ads features: `script-src`, `connect-src` and `img-src`.
- The kit owns the list. A manifest cannot name a host.
- Put the start code of the tag in a script file of the site. Inline code that a script adds in the browser has no hash, and an api part has no inline hashes at all.
- The provider runs code in the page. Do not use the key on a page with a session without a review.

### Limits of an MCP request

`/mcp/<id>` and `/connector/<id>` take a batch of at most 8 `tools/call` messages. A bigger one, or one with two requests of the same id, is a 400 with the JSON-RPC error -32600, and no call of it runs. A body over 1 MB is a 413 with the JSON-RPC error -32000.

### The connector profile

The tools of `ctx.connector` answer at `/connector/<id>`. By default the server there has the name `agentage-<id>` and no instructions. `ctx.connectorInfo` sets its identity:

```ts
ctx.connectorInfo({
  name: 'find-things',
  title: 'Find things',
  websiteUrl: `${ctx.extension.origin}/mcp`,
  instructions: 'Use search to find a thing.',
  cache: {
    list: { ttlMs: 21_600_000, cacheScope: 'public' },
    result: { ttlMs: 600_000, cacheScope: 'public' },
  },
});
```

- Only `name` is required. The version is the package version. `/mcp/<id>` does not change.
- `cache.list` goes on the answer of `tools/list`, at the top level and in `_meta`. `cache.result` goes in the `_meta` of a tool result, never on a tool error.
- `ttlMs` is at most 24 hours.
- `cacheScope: 'public'` on `result` needs `scope: 'public'` on every connector tool. On `list` it needs an open `mcp.listing`. Else the part does not start.

The ui part is a `widgets` map on [`@agentage/widget`](../packages/widget).

Every extension, with or without an app part, can declare its look with `agentage.icon` and
`agentage.color`. The release record, the discovery document and the host document row carry them.

The app part is one root component in `src/app/index.tsx`, its default export. It imports
`react`, `react-dom` and `@agentage/extension/app`; the shell gives one copy of each. Turn it on with
`parts.app: true` and give its nav row:

```json
"agentage": { "id": "probe", "parts": { "api": true, "app": true },
  "app": { "title": "Probe", "icon": "radar", "order": 10,
    "nav": [{ "title": "Runs", "path": "runs", "icon": "list" }] } }
```

- [manifest.md](manifest.md#keys) lists every key of `agentage.app` (`nav`, `pages`, `pinned`, `settings`, `shell`), its limits and its default. Discovery carries them.
- The docs shell draws its left navigation from the `nav` of the open app. For a path of the primary extension that is not a declared page, it shows its not found page.
- An app gets the switches of `shell` as `useAppShell().extensions`, and the shell never hides its row.
- The app is no image and no child process. The host serves `dist/app` as static files.
- The one container (the kit host on an app host) serves them too, anonymous, at `/app/{id}/*`, and its nav row (`title`, `icon`, `order`, `entry`, `css`) as JSON at `/app/{id}/`. An app host router reads that row into its host document and forwards `/app/{id}/*`.
- Load a large part of an app on demand with `import()` (`React.lazy`): the build puts it in a chunk of its own. See [tool.md](tool.md#the-app-bundle).
- The tool's `app` command writes `dist/app`; `build` does it too. See [tool.md](tool.md).
- `check` warns on `fetch(` in `src/app`: an app calls its api through `useAppHost().api`.
- The app runs in the shell page, under its Content Security Policy (`default-src 'self'`, no `unsafe-inline`, no `unsafe-eval`; [shell-dashboard](../packages/shell-dashboard/README.md)):
  - Scripts, stylesheets and `fetch` calls: the page origin only. A script, a stylesheet or a call on another origin is refused.
  - Images and fonts: the page origin and `data:` URLs. A remote image or font does not load.
  - Styles: classes from the compiled `dist/app` stylesheet, or the React `style` prop. An injected `<style>` element, and a `style` attribute in an HTML string, are refused.
  - No `eval` and no `new Function`.
  - A refusal is a "Content Security Policy" error in the browser console and a `securitypolicyviolation` event on the page.
- `check` refuses an app part whose package.json does not declare `@agentage/components` in `>=0.21.0 <1.0.0` (the app build uses its tokens); `@agentage/extension` lists it as an optional peer. An app part that declares only `@agentage/design-system` is refused with the advice to switch. Both together give a warning.

The manifest is the `agentage` block of the extension's `package.json`: [manifest.md](manifest.md) is
its reference. See [the probe extension](https://github.com/agentage/examples) for every part kind.

## Store

A postgres store adds two folders:

- `migrations/NNN-name.sql`: applied in order, each once, and recorded in `_migrations`. A failing
  file is named and rolled back.
- `seeds/`: runs once, on an empty store. An empty store has no `_migrations` row and no table
  except the kit's own. If the first run fails, the next run tries the seeds again.

A PGlite data folder records the PostgreSQL major that made it (`PG_VERSION`). A folder of
another major is refused before PGlite opens it, with the code `DATA_VERSION`, both majors and
the path; the folder is not changed. PGlite 0.5 is PostgreSQL 18, PGlite 0.6 is PostgreSQL 19.

The kit's migration `kit:002-own-table` adds the SQL function `agentage_own_table('<table>')`: row
level security (forced) on a table with an `owner_sub text` column, the policy "the row of the bound
owner only", `owner_sub` defaulting to that owner, and grants to the role `agentage_app` (made when
missing). Only a query bound to an owner sees rows (`ownedStore`, internal);
on a server where the migrate user is not a superuser, its plain `ctx.store` queries then see none.

`ctx.store` is a ready connection pool. A query gets 10 s. A connection gets 5 s. A store that
cannot answer gives `UNAVAILABLE` (503, with `Retry-After`), never a 500.

A clickhouse store has no migrations. In the host, with `AGENTAGE_STORE_URL_FILE` set,
`clickhouseOf(ctx)` gives `query` (named `{name:Type}` parameters), `command`, `insert` and `ping`;
elsewhere its calls say the store is missing. See
[Estate stores in the host](part-image.md#estate-stores-in-the-host).

A git store is a folder. `ctx.store.gitRoot` is `data/{id}` (a temp folder when the host has no
data folder); the part lays out its repos there and runs `git` itself. The host holds the data lock,
so one process writes the folder. Run each `git` with `{ cwd: ctx.store.git.cwd, env:
ctx.store.git.env }`: the env has only `PATH` from the parent, `HOME` = the root, no system or global
config, hooks off (`core.hooksPath=/dev/null`), no prompt, and the protocols `file:http:https`
only. In the cloud, `ctx.store.git.remote` is the store-git URL to push to, with no credential in
it; the credential is an `http.<remote>.extraHeader` in the env, so it never shows in argv, a URL
or git error text. Never log the env. `ctx.store.query` refuses. `/health` checks that the root is
writable (`checks.store`, `checks["store:git"]`).

### Data folder

A package with a git database (`databases` with type `git`, local or cloud) and no postgres or
clickhouse store gets `ctx.dataDir`. It is the host's folder of the extension: `data/{id}` on the
daemon and `/data/store` in an image, where `git` is installed. With a git store it is the same
folder as `ctx.store.gitRoot`. The folder is on this node only: in the cloud it is a cache that a
redeploy can empty, so keep the durable copy in `ctx.db()`. On the daemon it lives until the
extension is removed. Run `git` yourself, as for a git store. Without such a database, or with no
host folder, `ctx.dataDir` is undefined. `createTestContext({ dataDir })` sets it in a test.

## Workers and commands

- Each worker run is saved in the table `agentage_job_runs`. A row holds the job, start, end,
  status and log. The log is cut at 64 KB. The table keeps the last 50 runs per job.
- Without a store, the runs stay in memory. `/health` reports each job as `job:{name}`.
- A worker can also serve the runs of the own agents, with `ctx.agents.serve` ([tool.md](tool.md#serve-the-own-agents)).
- Commands answer with `out.log/warn/error/table/json/fail`.
- Exit codes: 0 ok, 2 usage, 1 failure. `--json` sends only `out.json` to stdout.

### Work folder

A worker that asks for `work` (see `parts.worker` in [manifest.md](manifest.md#keys)) gets a
fixed-size work folder. The host names it in `AGENTAGE_WORK_DIR`. Use it for clones and other
files of one run.

```ts
import { workPath } from '@agentage/extension';

const repo = ctx.work.path(user, 'cache', `r${repoId}`); // in the worker part
const same = workPath(user, 'cache', `r${repoId}`); // anywhere, reads the env at each call
```

- `ctx.work.root` is the real path of the folder. `ctx.work.path(...segments)` joins under it.
- Each segment matches `^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$`, as the folders of the data service.
  A dot, a slash or `..` is `VALIDATION_ERROR`. Join a file name such as `repo.git` yourself.
- The deepest part of the path that exists must resolve inside the root. A link that leads out,
  or a dangling link, is `FORBIDDEN`. Check again after you create a link yourself.
- With no `AGENTAGE_WORK_DIR`, or a root that is not an existing folder, a call is `UNAVAILABLE`.
- A path below a part that exists as a file is `CONFLICT`. A link out is `FORBIDDEN` first.
- `ctx.work` in any part but the worker is `FORBIDDEN` on use. `workPath` reads only the env.
- `createTestContext({ extension: { part: 'worker' }, workDir })` gives a test folder.

## Egress proxy for a child process

An own worker (`parts.worker.own: true`) runs on a closed network. Its only way out is the egress proxy that the estate sets in `HTTPS_PROXY`. Node `fetch` uses it already when `NODE_USE_ENV_PROXY=1` is set. Part code must not read `process.env`, but a child process (git, a model runtime) gets an env that the part builds by hand. For this, use `ctx.egress.env()`.

- It returns `{ HTTPS_PROXY, https_proxy }` when the process has a proxy, and `{}` when it has none, so a local run works.
- It returns `{}` on every part that is not the worker of an own service.
- The kit reads the env once, when it builds the ctx. The value can hold credentials: the kit never logs it, and the part must not log it.
- There is no list of the granted hosts in the ctx: the estate enforces the grant, and the process does not see it.
- In a test, pass `createTestContext({ egressProxy: 'http://fake:3128', extension: { part: 'worker' }, manifest })`, where the manifest has `parts.worker.own: true` (or `./package.json` of the same id has it). The test context follows the same rule as a real host: for any other part, or without the own worker, `env()` returns `{}`.

```ts
spawn('git', ['clone', url, dir], { env: { ...gitEnv, ...ctx.egress.env() } });
```

## Logs and spans

- `ctx.span(name, fn)` runs `fn` and writes one `span` row on the current agcid. The value and
  any throw pass through. It is on server parts and the cli.
- Every request is one `http` row, every `tools/call` one `mcp` row, every job run one `job` row.
- Machine routes (`/.well-known/*` and `/api/{id}/openapi.json`) are sampled: 1 of 1000 reads leaves a row.
  A status of 400 or more, or a time over 1 s, always leaves a row.
  A sampled row has `agentage.sample_rate` (0.001): divide a count by it. Other rows have no such field.
- The agcid (the request id) comes from the `agcid` header or `traceparent`. Without either, the
  kit mints one.
- `ctx.exit()` runs the normal SIGTERM shutdown. In a request it runs once the answer is sent.
  In `create` it depends on the host. The daemon and the one container of an extension wait until
  the extension listens. The image of one part stops at once, before it listens. Elsewhere it runs
  at once. Part code never touches `process`.
- `ctx.health(name, check)` adds a check to `/health`.
- `/health` writes the event `health.checks` on its first probe, then at most once in 5 minutes. It
  carries `agentage.health.status` (the worst state), `agentage.health.checks` (sorted strings
  `name=state`) and, from a host process, `agentage.health.parts`. A state is `ok`, `degraded` or
  `unavailable`. The event never carries an error text or an address. You write no code for it.

## Tests

- `createTestContext()`: the manifest defaults in `ctx.settings` (from `./package.json` of the same id, or the `manifest` option; your `settings` win), a recording log, `ctx.spans`, jobs you run with `runJob`, tools.
  `{ store: true }` gives a throwaway in-process postgres with the package's migrations and seeds.
  `{ args }` gives a command context that records its output. `{ shared }` gives qualified
  setting and secret values. `ctx.db(name)` opens an own database with its declared engine and the
  own migrations. A sqlite database is a throwaway file. A postgres database runs on PGlite, and
  takes about 400 MiB of memory. A git database is a folder. A used database is a throwaway SQLite
  file. Inside the extension package the keys are checked against its manifest.
- `startTestServer({ create })` tests an api part. `startTestMcp({ create })` tests an mcp part.
- `startTestServer` runs no token check by default. A handler that reads the caller gets the test
  caller of the context: `sub` `usr_test` with the one scope `{id}:read`. Pass `scopes` to run the
  real check: `startTestServer({ create, scopes: ['write'] })` (the caller holds `{id}:write`); `caller`
  sets a full caller, and both together throw. Each
  route is then checked for its scope: a missing scope is 403. `caller: null` is an anonymous
  request: `public` and `optional` routes answer, the others answer 401.
- Each `startTestServer` call builds its own part instance: it runs `create` again, so one test
  does not share state with the next. Call `close()` in `afterEach`.
- The throwaway folders of a context (`agentage-db-*`, `agentage-cli-*` in the OS temp folder) are removed when its `close()` runs. A process exit hook removes the ones a test never closed.
- `mcpSnapshot(url, '2025-11-25' | '2026-07-28')` from `@agentage/extension/tool` writes the
  committed `{id}.mcpc.json`.
- The wire schemas a client reads are in `@agentage/extension/contracts`.
