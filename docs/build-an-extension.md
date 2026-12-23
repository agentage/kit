# Build an extension

This page is enough to build one extension and get it green. The examples compile in a created extension; the word `template` in them is your id.

## 1. Create

```bash
npx @agentage/cli@latest extension create my-ext app api --no-install
cd extension-my-ext && npm ci
```

- Name the parts after the id, separated by spaces. Without parts, `create` keeps all eight. Keep at least one of `pages`, `ui`, `api` or `mcp`. The folder is `extension-<id>`.
- `--into <dir>` writes `<dir>/<id>` for a shared repo (for example `extensions/`), with no repo files of its own, and prints the edits for the repo root.
- `--no-install` only copies the folder: no `npm ci`, no build, no daemon. Use it in automation. In the folder, run `npx agentage`: it runs the cli that `package.json` pins.
- `npm ci` can print `EBADENGINE` for `jsdom` (a test tool) on a Node older than 22.22 or 24.15. The warning is harmless: `engines.node` stays `>=22`.
- The id has lowercase letters, digits and `-`, and starts with a letter. `create` refuses a part name (`app`, `api`, `ui`, `mcp`). `check` refuses other reserved ids (`extension`, `auth`, `shell`) and ids over 32 characters.

## 2. Pick the parts

| Part     | Use it for                                                     |
| -------- | -------------------------------------------------------------- |
| `pages`  | static pages served by the kit: a map of path to text or bytes |
| `app`    | a React page in the app shell, at `/<id>`                      |
| `ui`     | widgets (custom elements) built on `@agentage/widget`          |
| `api`    | HTTP routes under `/api/<id>/`                                 |
| `mcp`    | MCP tools, served as `<id>_<name>`                             |
| `worker` | jobs on a five-field cron                                      |
| `cli`    | terminal commands, one handler per command in the manifest     |
| `store`  | a postgres store: `migrations/` and `seeds/`, no `src/` folder |

## 3. The api part

`src/api/index.ts` exports only `create`. Declare each route with `route(method, path, { summary, scope?, input?, output? }, handler)`. The methods are `get`, `post`, `put`, `patch` and `delete`. A path segment `{name}` arrives in `req.params`.

- The handler returns plain data. The kit wraps it in the envelope `{ success: true, data }`.
- `input` is a Zod object, read from the query on `get` and `delete` (use `z.coerce` for numbers) and from the JSON body otherwise. It arrives validated as `req.input`; a bad input is a 400.
- `scope` is `read` (the default), `write`, `admin`, `public` (no token) or `optional` (no token or a read token). The scopes rank `read`, `write`, `admin`: a token passes a route when it carries `<id>:<verb>` of that rank or a higher one, so `<id>:write` passes a `read` route and `<id>:admin` passes all three.
- The caller is `req.caller` (`sub`, `scopes`). Its type is `Caller` on `read`, `write` and `admin` routes and `Caller | null` on `public` and `optional` routes. On the local daemon with no signed-in user it is still null, and on admin routes there. Write `req.caller?.sub ?? 'local'`.
- To fail with a status, `throw fail(code, message)` from `@agentage/extension`, for example `VALIDATION_ERROR` 400, `FORBIDDEN` 403, `NOT_FOUND` 404, `CONFLICT` 409, `RATE_LIMITED` 429, `UNAVAILABLE` 503.

```ts
// src/api/index.ts, inside create({ route })
const Theme = z.object({ theme: z.enum(['light', 'dark']) });
const themes = new Map<string, z.infer<typeof Theme>>();
const who = (req: { caller?: { sub: string } | null }) => req.caller?.sub ?? 'local';
const get = { summary: 'Read my theme', output: Theme };
route('get', '/theme', get, (req) => themes.get(who(req)) ?? { theme: 'light' as const });
const put = { summary: 'Set my theme', scope: 'write', input: Theme, output: Theme } as const;
route('put', '/theme', put, (req) => (themes.set(who(req), req.input), req.input));
```

### The plain admin scope

A signed-in admin on the cloud app host `admin.agentage.io` gets a 5-minute exchange token with the scope `admin` (no `<id>:` prefix). The token check lets this scope through only on a short session token: `jti` starts with `xt_`, `via` is `session` and the lifetime is 300 seconds or less. No long-lived token can hold it.

- It opens every `admin` route and MCP tool of every extension. It never opens `read`, `write` or `optional` (a bearer there is checked like read, so it gets 403), and on `public` it is anonymous. Per-user data stays closed.
- `req.caller.scopes` stays `['admin']`, and `req.caller.azp` names the extension the token was minted for. The kit request row adds `agentage.admin: wide`, `agentage.azp` and `agentage.jti`.
- To keep a route or tool closed to it, set `admin: 'own'` beside `scope: 'admin'`. Then only `<id>:admin` passes. The contract writes it as `x-agentage-admin: own`.
- Review rule: a new admin route that must stay closed to the admin app sets `admin: 'own'`.

## 4. The app part

`src/app/index.tsx` default-exports one React component. Call the own api with `useAppHost().api<T>(path, init?: RequestInit)` from `@agentage/extension/app`. The path is under `/api/<id>`. It returns the envelope `data`, or throws an error with `code` and `status`. Raw `fetch` in `src/app` is a lint error. `useAppHost().fetch(path, init?)` calls the same api and returns the `Response`, for a body that is not the envelope. Send a JSON body with its content type (a `GET` needs no `init`). This screen saves a setting with the `PUT` route above:

```tsx
import { useAppHost } from '@agentage/extension/app';
import { Alert } from '@agentage/components/alert';
import { Button } from '@agentage/components/button';
import { FormField } from '@agentage/components/form-field';
import { Select } from '@agentage/components/select';
import { useState } from 'react';

const THEMES = ['light', 'dark'].map((value) => ({ value, label: value }));

export default function App() {
  const { api } = useAppHost();
  const [theme, setTheme] = useState('light');
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const save = async () => {
    setPending(true);
    const init = { method: 'PUT', headers: { 'content-type': 'application/json' } };
    await api('/theme', { ...init, body: JSON.stringify({ theme }) }).then(
      () => setError(''),
      (err: Error) => setError(err.message)
    );
    setPending(false);
  };
  return (
    <section className="flex max-w-xl flex-col gap-4 p-6">
      <FormField label="Theme">
        <Select options={THEMES} value={theme} onValueChange={setTheme} />
      </FormField>
      <div>
        <Button pending={pending} onClick={() => void save()}>
          Save
        </Button>
      </div>
      {error !== '' && <Alert variant="destructive">{error}</Alert>}
    </section>
  );
}
```

The api validates the input: the screen shows the message of the error and does not repeat the rule.

Build the UI only from `@agentage/components`, by subpath (`@agentage/components/button`); `check` accepts any `0.x` from `0.21.0` on. Find components in the catalog <https://components.agentage.io>. The props are in `node_modules/@agentage/components/dist/components/<name>.d.ts`.

### Fill the shell

The shell is the frame. The app fills named places in it with `Region`, `Popup`, `PanelTab` and with calls of `useAppShell()`. Write only the content. Do not write markup that the shell owns (menu items, rows, bars, tabs).

The frame is a grid of three panels. Each panel has one header row and one body. The boxes of a row touch with one 8 px gap, every header box is 28 px high at the same top, and every row spans the panel from edge to edge with a 1 px inset. The app fills the `region` and `api` boxes. The shell owns the `shell` boxes.

![The shell grid: three panels; solid boxes are places the app fills, dashed boxes are shell areas](../packages/shell-dashboard/docs/shell-grid.svg)

The same grid as text:

```text
 left                      center                                                      right
+-----------+-----------+ +-----------+------+-------+     +------------+-------+ +--------+-------+--------+
| host      | history   | | side pane | lead | title | ... | setActions | tools | | tabs   | panel | window |
+-----------+-----------+ +-----------+------+-------+-----+------------+-------+ +--------+-------+--------+
| search                | | side      | main                                  | | <PanelTab> body          |
+-----------------------+ |           | (the app root)                        | | (Details, History, ...)  |
| pinned (when any)     | |           |                                       | |                          |
+-----------------------+ |           |                                       | |                          |
| apps                  | |           |                                       | |                          |
| (rows, declared items)| +-----------+---------------------------------------+ |                          |
+-----------------------+ | bottom (title, count, collapse)                    | |                          |
| nav (Region)          | |                                                   | |                          |
+-----------------------+ +---------------------------------------------------+ +--------------------------+
| account               |
+-----------------------+
```

`window` is the room of the desktop window buttons (desktop only). An app sends a notice with `notify`: the shell shows it as a toast for 5 s and keeps no history (an inbox is an extension).

The left panel: the shell lists each installed extension and the items it declares (`agentage.app.nav`: items, or groups of items, one level of groups; in the docs shell the list is the left navigation of the open app), pinned extensions first; the open app can add its own list with `Region name="nav"`.

| API                                                                                       | What goes there                                   | What the shell gives                                                                                                                                                                                    | What the app writes                                                 |
| ----------------------------------------------------------------------------------------- | ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| `children` (`main`, the default)                                                          | The page.                                         | The size and the clip. A skip link and focus target `#main`.                                                                                                                                            | The layout and the scroll box of the page.                          |
| `<Region name="lead">`                                                                    | The path to the page, such as a breadcrumb.       | One row height, left of the title. It clips what does not fit.                                                                                                                                          | Links, short. Lead shows the path; the title select shows the page. |
| `<Region name="side">`                                                                    | A tree or a list, left of the page.               | A pane of 200 to 420 px with a splitter. A toggle at the left of lead hides it (kept). A drawer on a phone. It shows only when filled.                                                                  | The tree. It handles its own keys and selection.                    |
| `<Region name="nav">`                                                                     | The app's own list in the left panel, below Apps. | A box below the app rows. An empty region hides the box.                                                                                                                                                | A list built from `@agentage/components` (`NavTree`, `NavRow`).     |
| `<Region name="bottom" title count?>`                                                     | A log or an activity list.                        | The bar (title, count, collapse button, a click on the bar toggles), the splitter while open, the open state per app.                                                                                   | The rows.                                                           |
| `setPages([{ title, path }] \| null)`                                                     | The pages of the app.                             | The title select, the current page mark, navigation and focus. With 2 or more pages and no declared items, the pages are the items under the app row.                                                   | A title and a path (relative to `/{id}/`) for each page.            |
| `setActions([{ label, icon?, onSelect?, href?, disabled?, pinned?, pressed? }] \| null)`  | The commands of the page.                         | Pinned items with an icon are icon buttons in the center header (tooltip and name = label, `aria-pressed` for `pressed`). The rest go in "...". Pinned items move into "..." when the header is narrow. | Labels, icons and handlers. No markup.                              |
| `<Popup id title size>` with `openPopup(id)`, `closePopup()`                              | A dialog of the app, such as a rename form.       | The frame: title bar, close, drag, resize, focus trap, Escape, focus return, backdrop. One popup at a time in the whole shell.                                                                          | The body. Open it by its id.                                        |
| `<PanelTab type title icon>` with `openTab(type, { key, title })`, `closeTab(type, key?)` | A tab type of the right panel, such as History.   | The tab in the strip, `?tab=<type>` or `?tab=<type>:<key>` in the URL (reload, Back, Forward), the keys, close, the New tab menu. The same type and key focuses the open tab.                           | The body of one tab, as a function of its `key`.                    |
| `<PanelTab type="details">`                                                               | The details of the page.                          | The Details tab: its title and icon.                                                                                                                                                                    | The body. Open it with `openTab('details')`.                        |
| `navigate(path)`, `notify({ text, kind? })`                                               | Go to a page of the app; send a notice.           | History, focus and the toast (5 s, no history).                                                                                                                                                         | The path or the text.                                               |

Lifetime: the shell clears everything an app set (pages, actions, regions, popups) when the app unmounts, and parks its tabs until the user comes back. The setters are safe on every render: call them in an effect with no dependency list and return nothing. Equal values change nothing, and the newest `onSelect` runs.

An extension can declare items under its row in the manifest, so they show before the app opens:

```json
"agentage": { "app": { "title": "Factory", "nav": [{ "title": "Runs", "path": "runs", "icon": "list" }] } }
```

A page that has no navigation row is declared in `agentage.app.pages`: a list of paths with a leading `/`, relative to the app (`/theming` is `/{id}/theming`, and `/theming` on the primary extension). A final `/*` allows every path below it (`/components/*` allows `/components/forms` and `/components/forms/a`, not `/components`). The key is optional:

```json
"agentage": { "app": { "title": "Docs", "nav": [ ... ], "pages": ["/theming", "/components/*"] } }
```

- With the key (an empty list too), the known pages are the app root, each `path` in `nav` (flat items and group items) and each entry of `pages`; any other path is not a page: the router of an app host answers it with status 404 and the same shell page, which shows "Not found", and the docs shell shows the same page on a client move. `isKnownPage` of `@agentage/extension/host` gives the answer. Api routes, static files and the files of the app (`/llms.txt`, `.md` mirrors, `robots.txt`, `sitemap.xml`) are not page paths.
- With no key, every path is a page (free routes, for an app that shows its own paths) and the status is as before.
- An entry starts with `/`, has segments of `A-Z a-z 0-9 . _ ~ -` (no `.` or `..`, no empty segment, no end `/`, at most 200 characters) and `*` only as the last segment written `/*`; at most 200 entries. `extension check` and the manifest schema refuse anything else with the rule in the message. A trailing slash and the query of a request do not change the answer.

Three more fields of `agentage.app` put an extension in the shell's own places:

| Field      | Type                       | What the shell does                                                                                                                                                         |
| ---------- | -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pinned`   | `boolean`, default `false` | Lists the row in the first group of the left panel, above Apps, with no heading, by `order`, then title. For an extension a host installs with the shell (an inbox).        |
| `settings` | `{ title?, path }`         | One entry under "Extensions" in the settings dialog (`title`, else the app title). Choosing it closes the dialog and opens `/{id}/{path}`; the page is the app's own.       |
| `shell`    | `["extensions"]`           | Only for the id `marketplace` of an `@agentage/` package: gives the app the user's extension switches; see Preferences. An app host or cli of an older kit refuses the key. |

```json
"agentage": { "app": { "title": "Inbox", "icon": "bell", "pinned": true } }
```

```json
"agentage": { "app": { "title": "Account", "settings": { "title": "Account", "path": "settings" } } }
```

`settings.path` follows the rules of a `nav` path (relative to `/{id}/`, no `.` or `..`). `agentage.app.settings` is a page of the app; it is not `agentage.settings`, the config values of the extension.

#### Migration

| Before                                             | Now                                                                        |
| -------------------------------------------------- | -------------------------------------------------------------------------- |
| `<Region name="actions">` with buttons             | `setActions([{ label, icon, pinned: true, onSelect }])`                    |
| `setMenu([...])`                                   | `setActions([...])` (items without `pinned` go in "...")                   |
| `<Region name="aside">` and `openAside('details')` | `<PanelTab type="details">{() => ...}</PanelTab>` and `openTab('details')` |
| `closeAside()`                                     | `closeTab('details')`                                                      |
| `?details=1`, `?inbox=1`                           | `?tab=details`; an inbox is an extension (`agentage.app.pinned`)           |
| `setNavSection({ title, items })`                  | `<Region name="nav">` with a `NavTree`, or `agentage.app.nav` items        |
| `<Region name="bottom">` with a separate bar call  | `<Region name="bottom" title count>`                                       |
| `Split`, `useSplit`                                | `<Region name="side">`; the shell owns the splitter and the toggle         |
| An effect that returns `() => setX(null)`          | Nothing: the shell clears on unmount                                       |

### Platform, host and sign-in

`useAppHost()` tells the app where it runs and lets it ask the shell to sign in or out. The shell keeps the session; no token reaches the page or the app.

| Fact or call        | Type                                            | What the shell does                                                                                                                                                                                           |
| ------------------- | ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `platform`          | `'web' \| 'desktop'`                            | Reads it once at start: the desktop app user agent (or `?desktop=1`) is `desktop`. On `desktop` it shows the window buttons box, the drag regions and the host select.                                        |
| `layout`            | `'wide' \| 'narrow' \| 'phone'`                 | Live: the component renders again when it changes. `phone` below 760 px (the same rule as the CSS), `narrow` below 1100 px after the interface zoom, else `wide`.                                             |
| `host`              | `{ kind: 'cloud' \| 'local' \| 'hybrid', url }` | `kind` comes from `/shell/session`. A host sends `local` or `cloud` today; `hybrid` is served by the local adapter. An unknown kind mounts no app (an error card).                                            |
| `user`              | `{ id, name?, email? } \| null`                 | The session user, the same one the account area shows.                                                                                                                                                        |
| `scopes`            | `string[]`                                      | A hint only. A local host gives every verb of the own extension; a cloud host sends none (`[]`). Do not hide a write control because of `scopes`: call the api, the api decides (403).                        |
| `signIn()`          | `() => void`                                    | Signed out: goes to the host's sign-in page and comes back to this page. Signed in: reads the session again.                                                                                                  |
| `signOut()`         | `() => Promise<void>`                           | Ends the session where the host has a sign-out (a cloud host), then shows the sign-in screen. A local host has none: the call does nothing.                                                                   |
| an api answer `401` | (inside `api` and `fetch`)                      | Reads the session again, once for a burst of 401s. No user: the sign-in screen, the app closes. Still signed in: the app gets the error (`AppApiError`, `status` 401). A `403` or `503` is only an app error. |

The shell also reads the session again when the tab shows again, and every 5 minutes while it is visible.

```tsx
import { useAppHost } from '@agentage/extension/app';

export const Where = () => {
  const { platform, layout, host, user, signOut } = useAppHost();
  return (
    <p>
      {platform}, {layout}, {host.kind}, {user?.name ?? 'signed out'}
      <button onClick={() => void signOut()}>Sign out</button>
    </p>
  );
};
```

### Preferences

The shell reads the preferences of the signed-in user once, when the page starts: one `GET /api/platform/preferences` (the extension `platform` on core, reached through the host). An app reads and writes only the document of its own extension id.

```tsx
import { useAppPreferences } from '@agentage/extension/app';

export const ViewToggle = () => {
  const { data, ready, save } = useAppPreferences<{ view: 'list' | 'grid' }>();
  const next = data.view === 'grid' ? 'list' : 'grid';
  return (
    <button disabled={!ready} onClick={() => void save({ view: next })}>
      {data.view ?? 'list'}
    </button>
  );
};
```

- `data`: the document, `{}` when none is stored. `save(object)` sets those top-level keys; `save(fn)` gets the stored document and returns the whole new one. A save is one `PUT` with `If-Match`; when another tab or device wrote first (412), the shell runs the change again on the stored document and sends once more, then the promise rejects.
- `ready` is `false` while the shell has no preferences: a host with no preferences route (the local daemon today), a failed read (404, 401, 5xx, 4 s time-out), or an older shell. Then `data` is `{}`, `save` rejects, and nothing is written. Keep a default for each key.
- A document is at most 64 KiB as JSON; a user has at most 100 documents. A preference is the same on every host and machine of the user.
- "Off for me": the shell document `shell` is `{ "enabled": { "<id>": false } }`. The shell hides that id's nav row; its URL shows "<Title> is off for you" in place of the app. It hides only: the extension stays installed and its api answers as before. Only the app of the id `marketplace` with `agentage.app.shell: ["extensions"]` gets `useAppShell().extensions` (`get(id)`, `set(id, true | false | null)`, `ready()`, `subscribe`), and its row is never hidden. On a host with no such app the choices hide nothing.
- An app that imports `useAppPreferences` needs a shell of this kit or newer: an older shell has no such export, and the app does not load.

## 5. Share types

A part imports only its own folder and `src/lib/`. Put the code that parts share in `src/lib/`, with its test beside it. `create` removes a `src/lib` file that no kept part imports. A type-only import (`import type`) from another part is allowed. A value import is refused by the `sealing` rule.

## 6. Tests

Tests sit beside the code in `src/<part>/`. The config files are the kit's presets (`@agentage/extension/config/eslint`, `vitest`, `prettier` and the tsconfig bases). The vitest floor is 70% for each of statements, branches, functions and lines. Branches fail first: every `?.`, `??`, `||` and `if` adds a branch that a test must reach. Do not write a fallback that no test reaches, return early while data loads, and test one failure path of each handler and of the screen.

- `vitest.config.ts` sets no `globals`: a new test file needs `import { describe, expect, it } from 'vitest'`.
- `startTestServer({ create })` runs the api part in the real kit app with no token check. The caller is `usr_test` with the one scope `<id>:read`; the id comes from `package.json`. Pass `scopes` to run the real token check: the caller is `usr_test` with `<id>:<verb>` for each verb (`read`, `write`, `admin`). A missing scope is 403: `scopes: ['read']` on a `write` route gives 403. `caller: null` is anonymous: on a route with `read`, `write` or `admin` scope it answers 401 `UNAUTHORIZED`. `caller` and `scopes` together throw. To test the anonymous fallback (`req.caller?.sub ?? 'local'`), use a route with scope `public` or `optional`. A caller binds to one server: to test another caller, start another server. Each call runs `create` again, so tests share no state. Call `close()` after. `startTestMcp({ create })` does the same for the mcp part.
- The app part: import `cleanup`, `click`, `mount`, `pick` and `type` from `@agentage/extension/app/test-host`, call `afterEach(cleanup)`, and start the file with `// @vitest-environment jsdom` (see `src/app-part.test.tsx`). A recorded call has `id`, `path`, `method`, `headers` and `body` (parsed JSON). The `path` is relative to the api: `/prefs`, not `/api/<id>/prefs`. `reply` is a function of the call; the value it returns is wrapped in the `{ success, data }` envelope unless it is a `Response`. To test a refused call, make `reply` throw an `Error`: the screen shows its message.

```tsx
import { type TestVerb, createTestContext, startTestServer } from '@agentage/extension';
const json = { 'content-type': 'application/json' };
const put = (theme: unknown) => ({ method: 'PUT', headers: json, body: JSON.stringify({ theme }) });
// src/api/index.test.ts: one server per caller; PUT /theme has scope write.
const add = async (who: { scopes: TestVerb[] } | { caller: null }, theme: unknown = 'dark') => {
  const one = await startTestServer({ create, ctx: createTestContext({ store: false }), ...who });
  const { status } = await one.fetch('/api/template/theme', put(theme));
  await one.close();
  return status;
};
expect(await add({ scopes: ['write'] })).toBe(200);
expect(await add({ scopes: ['write'] }, 'red')).toBe(400);
expect(await add({ scopes: ['read'] })).toBe(403);
expect(await add({ caller: null })).toBe(401);
const { record, el } = await mount(<App />, { reply: () => ({ theme: 'dark' }) });
await pick(el.querySelector('[role="combobox"]'), 'dark');
await click(el.querySelector('button:not([role="combobox"])')); // a Select trigger is a button too
expect(record.calls.at(-1)).toMatchObject({
  method: 'PUT',
  path: '/theme',
  body: { theme: 'dark' },
});
```

## 7. The loop

1. `npm run fix`: format, lint fix, build, then `npm run check -- --write` (`agentage extension check --write`, the cli version that `package.json` pins). It writes the contract files (`openapi.json`, `<id>.mcpc.json`) from the built code. Commit what it changed.
2. `npm run verify`: `format:check`, lint, type-check, tests with coverage, build, then `npm run check`. It only checks and changes no source or contract file, so CI fails on an unformatted file or a stale contract. An extension made before this script has a `verify` that also writes: copy the two scripts from the template.
3. `check` must print `PASS <id> <version> conforms (7 rules)`. It reads `dist/`: build first. On FAIL, it names the rule:

- `manifest`: the `agentage` block of `package.json` is valid. Fix the id or the block.
- `entries`: `dist/` exists, each part exports only `create`. Build; move other exports to `src/lib`.
- `surface`: `openapi.json` and `<id>.mcpc.json` equal the code. `npm run fix` writes them; run `npm run build` first when you run `check` alone.
- `stack`: express 5, zod 4, `@modelcontextprotocol/server` 2, the kit in `engines.agentage`. Fix the ranges.
- `store`: the migrations apply on postgres (skipped without Docker). Add a new migration; never edit one that ran.
- `sealing`: no `process`, no `listen()`, no absolute agentage URL, no import of another part. Read settings from `ctx`.

## 8. Run it

`npx agentage extension up` needs one git commit: `git init -b master && git add -A && git commit -m init`. It runs the folder on the local daemon and reloads each saved change in `src/`. The app page is `http://127.0.0.1:4243/<id>` and the api is `http://127.0.0.1:4243/api/<id>/...`. Ctrl-C stops the watch; the daemon keeps the extension until `npx agentage extension down`.

## 9. Replace the starter

Each kept part starts with a small stub. Rename or delete, part by part:

- api, mcp: the routes in `src/api/index.ts` and the tools in `src/mcp/index.ts`. Keep `/ping`: the gate calls it without a token.
- store: `migrations/001-init.sql`. Never edit a migration that ran: add a new one.
- app, ui, worker: `src/app/index.tsx`, `src/ui/hello-tile.tsx` and the job `tick`. Tests sit beside each, and `src/app-part.test.tsx`.
- `docs/parts.md` describes the starter. Run `npm run fix` to write `openapi.json` and `<id>.mcpc.json` again.

## 10. Done

- [ ] `npm run verify` is green, coverage at 70% or more, and it prints the `check` PASS line.
- [ ] The starter is renamed or replaced; `README.md` names only the parts you kept.
- [ ] Each kept part has its tests beside it. Under `up`, the page and each route answer as the tests say.

## Deploy

A release deploys nothing. An operator lists the extension on an app host. The rows for that are in the `CLAUDE.md` of the created extension, section "The deployment row". Do not repeat them.
