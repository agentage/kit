# @agentage/extension/app

This workspace (`packages/app`, private) is published only inside the kit: the kit build copies its
`dist` to `dist/vendor/app` (`scripts/inline-app.mjs`). React 19 is an optional
peer of the kit. The kit lists `@agentage/components` 0.27.0 as an optional peer for the apps
that build their content with it; `check` accepts `^0.21 || ^0.22 || ^0.23 || ^0.24 || ^0.25 || ^0.26 || ^0.27 || ^0.28` in an app part.

The one import of an agentage app. An app is one root component (the default export of
`src/app/index.tsx`); the shell mounts it in the `main` region and gives it these hooks. The app has
no code for layout, auth or storage.

The shell serves one copy of React and of this package through an import map: an app bundle keeps
`react`, `react-dom` and `@agentage/extension/app` external.

## The calls

The public surface: the default children (`main`), four region names (`lead`, `side`, `nav`,
`bottom`), two components (`Popup`, `PanelTab`) and eight port calls.

| Call                                  | What it gives                                                                                                                                                                                                                                                            |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `useAppShell()`                       | `{ id, route: { path, query }, notify({ text, kind }), navigate(page), setPages(pages \| null), setActions(items \| null), openPopup(id), closePopup(), openTab(type, options?), closeTab(type, key?) }`; `route.path` is the page after `/{id}/`                        |
| `useAppHost()`                        | `{ id, extension: { id, version }, host: { kind, url }, platform, layout, user, scopes, signIn(), signOut(), api(path, init?), fetch(path, init?) }`; `api('/echo')` calls `/api/{id}/echo` and returns the envelope `data`; see Platform, host and sign-in              |
| `useAppPreferences<T>()`              | `{ data, ready, save(change) }`: the document of the app's own extension id from the user's preferences (`{}` when none); `save({ key })` sets keys, `save(fn)` replaces; `ready` is false with no preferences (save then rejects); see build-an-extension "Preferences" |
| `useAppState(key, init)`              | `[value, set]`, kept by the shell per app and key: a remount (a new build, an update) keeps it; every reader of a key sees one value                                                                                                                                     |
| `<Region name>`                       | renders its children into a frame region (`lead`, `side`, `nav`) as a React portal, inside an error boundary                                                                                                                                                             |
| `<Region name="bottom" title count?>` | the bottom panel: the shell draws the bar from `title` and `count` (collapse button, open state per app); the children are the body                                                                                                                                      |
| `<Popup id title size>`               | a popup the shell draws and manages (one at a time in the shell); `openPopup(id)`, `closePopup()` open and close it; the body is a portal                                                                                                                                |
| `<PanelTab type title icon>`          | a tab type of the right panel; `openTab(type, { key, title })` opens one tab per key (the same key focuses it), `closeTab(type, key?)` closes it; the child is a function of the tab `key`                                                                               |
| `<PanelTab type="details">`           | the built-in Details tab: the shell gives its title and icon                                                                                                                                                                                                             |
| `AppBoundary`                         | the error boundary the shell puts around each app root and `Region`                                                                                                                                                                                                      |
| `AppApiError`                         | what `api` throws: `code` (the envelope code, `FORBIDDEN` for a refused path, else `HTTP_<status>`), `status`                                                                                                                                                            |

`setActions([{ label, icon?, onSelect?, href?, disabled?, pinned?, pressed? }])` gives the page commands: pinned items with an icon are icon buttons in the center header (the label is the tooltip and the name; `pressed` sets `aria-pressed`), the others go in the "..." menu, and pinned items move into "..." when the header is narrow. An item with `href` and no `onSelect` is a real link (a middle click and copy address work) in both shells; with both, a pinned item still follows the link and the "..." entry runs `onSelect`; a disabled link is a disabled button, and `pressed` does not apply to a link. `setPages` is the title select in the dashboard shell and the section tabs in the docs shell; with 2 or more pages and no items in the manifest, the dashboard lists them under the app row. The docs shell writes the search text to the query `?q=`; an app reads it from `route.query.q` and filters its own `nav` region (a convention, not a contract).

The setters are safe on every render (equal values change nothing and the newest `onSelect` runs), and the shell clears all an app set when the app unmounts: call them in an effect with no dependency list and return nothing.

The right panel tab is in the URL: `?tab=<type>` or `?tab=<type>:<key>` (`?tab=details`, `?tab=history:a.md`). A reload restores it, and Back and Forward follow it.

### Platform, host and sign-in

| Fact or call | Type                                          | What the shell does                                                                                       |
| ------------ | --------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `platform`   | `'web' \| 'desktop'`                          | Read once at start: the desktop app user agent (or `?desktop=1`) is `desktop`.                            |
| `layout`     | `'wide' \| 'narrow' \| 'phone'`               | Live. `phone` below 760 px, `narrow` below 1100 px after the interface zoom, else `wide`.                 |
| `host.kind`  | `HostKind` = `'cloud' \| 'local' \| 'hybrid'` | From `/shell/session`, parsed by `hostKindOf` (unknown: `null`, no app). `hybrid` uses the local adapter. |
| `user`       | `AppUser \| null`                             | The session user, the same one the account area shows.                                                    |
| `scopes`     | `string[]`                                    | A hint only: a cloud host sends none. Call the api; the api decides.                                      |
| `signIn()`   | `() => void`                                  | Signed out: the host's sign-in page, back to this page. Signed in: the session is read again.             |
| `signOut()`  | `() => Promise<void>`                         | The host's sign-out (none on a local host), then the sign-in screen.                                      |
| api `401`    | inside `api`, `fetch`                         | One session read for a burst. No user: the sign-in screen. Else the app gets `AppApiError` 401.           |

No token and no refresh call reach the app. The full table is in `docs/build-an-extension.md`.

### Fill the shell

The grid, the table of what goes where and the migration table are in `docs/build-an-extension.md` ("Fill the shell").

## Rules the code enforces

- `api(path)` refuses a path that does not start with one `/`, has a scheme, a backslash, or `..` or
  `.` as a path segment (also URL-encoded; the query may hold them): `AppApiError` `FORBIDDEN`, no request is sent. It sends
  `X-Agentage-App: {id}` and an `agcid`; the daemon refuses a request whose header names another id.
  The header is declared by the app itself: a guard against mistakes, not a boundary.
- Limit: an app runs in the same JavaScript realm as the shell. A raw `fetch` with no header is not
  stopped on the machine; `extension check` warns on `fetch(` in `src/app`.
- The shell owns the side pane, its splitter and its toggle (`ag.side`, `ag.sidepane`), and the look of `.card-err`; the app ships no layout CSS.
- Below 760 px the side pane is a drawer over the page, opened by the same toggle.
- There is no `base.css`: a plain `<input>` has no border. Use the components `Input` (or give it a class).

## Theme

The kit has no theme of its own. The shell and the app build take the tokens only from
`@agentage/components` (`styles/tokens.css`, the Default theme), so an app utility such as
`bg-card` or `text-primary` matches the frame.

## Tests

`@agentage/extension/app/test-host` gives `TestHost`: the four regions as plain nodes and an in-memory host.
It records notices, api calls, pages (`record.pageLinks`), actions (`record.actions`), the bottom bar (`record.bottom`), the open popup (`record.popup`) and the typed tabs (`record.tabs`); it renders the open popup as a labelled `role="dialog"` node and each typed tab as a `[data-panel-tab]` node. `reply(call)` sets the api answer. `platform`, `layout`, `at` (host kind and url) and `user` (null: signed out) set what `useAppHost()` gives; a new `layout` renders the app again; `record.auth` lists the `signIn` and `signOut` calls.

```tsx
import { createTestRecord, TestHost } from '@agentage/extension/app/test-host';

const record = createTestRecord();
render(
  <TestHost id="probe" record={record}>
    <App />
  </TestHost>
);
// click Ping -> record.calls[0].path === '/echo?msg=hi'
```

## Host adapters

`HostAdapter` (`kind`, `url`, `version`, `user`, `scopes`, `request(id, path, init)`, `signIn`, `signOut`) is the
shell's seam to one host, not an app call: the shell and `TestHost` build it. The shell gives one adapter for each
kind (local and hybrid: the daemon; cloud: the session cookie, swapped for a token by the host). The path a hook
passes is already checked.
