# @agentage/extension/app

This workspace (`packages/app`, private) is published only inside the kit: the kit build copies its
`dist` to `dist/vendor/app` (`scripts/inline-app.mjs`). React 19 is an optional
peer of the kit. `Split` imports `@agentage/components` (^0.22.0): an app that renders it outside
the shell (tests) installs it; the shell's copy is in `vendor/app.js`. The kit lists it as an
optional peer (`^0.21 || ^0.22 || ^0.23 || ^0.24 || ^0.25 || ^0.26`).

The one import of an agentage app. An app is one root component (the default export of
`src/app/index.tsx`); the shell mounts it in the `main` region and gives it these hooks. The app has
no code for layout, auth or storage.

The shell serves one copy of React and of this package through an import map: an app bundle keeps
`react`, `react-dom` and `@agentage/extension/app` external.

## The calls

| Call                      | What it gives                                                                                                                                                                                                                                                                                                                                            |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `useAppShell()`           | `{ id, route: { path, query }, notify({ text, kind }), openAside(key), closeAside(), navigate(page), setPages([{ title, path }]), setMenu(items \| null), setNavSection(section \| null), setBottomBar({ title, count } \| null), openPopup(id), closePopup(), openTab(type, options?), closeTab(type, key?) }`; `route.path` is the page after `/{id}/` |
| `useAppHost()`            | `{ id, extension: { id, version }, host: { kind, url }, user, scopes, api(path, init?) }` (C7; `kind` is `local`, `desktop` or `cloud`); `api('/echo')` calls `/api/{id}/echo` and returns the envelope `data`                                                                                                                                           |
| `useAppState(key, init)`  | `[value, set]`, kept by the shell per app and key: a remount (a new build, an update) keeps it; every reader of a key sees one value                                                                                                                                                                                                                     |
| `<Popup id title size>`   | a popup the shell draws and manages (one at a time in the shell); `openPopup(id)`, `closePopup()` open and close it; the body is a portal                                                                                                                                                                                                                |
| `<PanelTab type title>`   | a tab type of the right panel; `openTab(type, { key, title })` opens one tab per key (the same key focuses it), `closeTab(type, key?)` closes it; the child is a function of the tab `key`                                                                                                                                                               |
| `<Region name>`           | renders its children into a frame region (`lead`, `actions`, `side`, `aside`, `bottom`) as a React portal, inside an error boundary                                                                                                                                                                                                                      |
| `<Split id init min max>` | two panes on the components `ResizableSplit` (px; arrows 16 px, Shift 64 px, Home, End, drag; `orientation`, `collapsible` with `useSplit().toggle()`); the size holds across a reload with no layout shift                                                                                                                                              |
| `AppBoundary`             | the error boundary the shell puts around each app root and `Region`                                                                                                                                                                                                                                                                                      |
| `AppApiError`             | what `api` throws: `code` (the envelope code, `FORBIDDEN` for a refused path, else `HTTP_<status>`), `status`                                                                                                                                                                                                                                            |

`setMenu([{ label, icon?, onSelect, disabled? }])` gives the items of the "..." menu next to the title in the dashboard shell; the shell draws them, and with no items it hides the "..." button. `setPages` is the title menu in the dashboard shell and the section tabs in the docs shell. `setNav(groups)` gives a docs shell the groups of its left navbar (`NavSection[]`, `path` relative to `/{id}/`); `null` removes them, and the dashboard shell keeps them without showing them. The docs shell writes the search text to the query `?q=`; an app reads it from `route.query.q` and filters its own content (a convention, not a contract). `setNavSection({ title, items })` adds a titled list of items (`title`, `path`, optional `icon` name, `meta` as a hint on the right, `depth` 0 to 3 as the indent) to the nav panel below the app rows while the app is open; `null` removes it. The current item is the longest `path` that equals the route or is a folder above it (`''` matches only the app root).

### Fill the shell

The dashboard shell is a grid of three panels. The app fills five regions (`lead`, `actions`, `side`, `aside`, `bottom`) and the page itself (`main`, the app root). It gives data with `setPages`, `setMenu`, `setNavSection` and `setBottomBar`, and registers popups (`Popup`) and right panel tab types (`PanelTab`). The shell owns all other boxes, the Inbox row and the notices. The grid and the table of what goes where are in `docs/build-an-extension.md` ("Fill the shell"). Open a page with `?regions=1` to see the boxes.

Keys of `openAside`: `inspect`, `details`, `inbox` (the shell puts the key in the URL, `?details=1`).

## Rules the code enforces

- `api(path)` refuses a path that does not start with one `/`, has a scheme, a backslash, or `..` or
  `.` as a path segment (also URL-encoded; the query may hold them): `AppApiError` `FORBIDDEN`, no request is sent. It sends
  `X-Agentage-App: {id}` and an `agcid`; the daemon refuses a request whose header names another id.
  The header is declared by the app itself: a guard against mistakes, not a boundary.
- Limit: an app runs in the same JavaScript realm as the shell. A raw `fetch` with no header is not
  stopped on the machine; `extension check` warns on `fetch(` in `src/app`.
- A `Split` is stored in `localStorage` key `ag.split.{app}.{id}` (and `.collapsed`); the CSS
  variables are the components ones (`splitVar`). The shell runs `SPLIT_PREPAINT` in the page
  head: it registers every key by that pattern, so the first paint is final.
- The shell owns the look of `.split`, `.sep` and `.card-err`; the app ships no layout CSS.
- Below 760 px a `Split` shows one pane; `pane` (0 or 1) picks it and the app gives the back button.
- There is no `base.css`: a plain `<input>` has no border. Use the components `Input` (or give it a class).

## Theme

The kit has no theme of its own. The shell and the app build take the tokens only from
`@agentage/components` (`styles/tokens.css`, the Default theme), so an app utility such as
`bg-card` or `text-primary` matches the frame.

## Tests

`@agentage/extension/app/test-host` gives `TestHost`: the six regions as plain nodes and an in-memory host.
It records notices, api calls, the aside key, pages, the open popup (`record.popup`) and the typed tabs (`record.tabs`); it renders the open popup as a labelled `role="dialog"` node and each typed tab as a `[data-panel-tab]` node. `reply(call)` sets the api answer.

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

`HostAdapter` (`kind`, `url`, `version`, `user`, `scopes`, `request(id, path, init)`) is the one seam per host kind. The shell
gives the local adapter (the daemon, no token); a cloud adapter comes later. The path a hook passes is
already checked.
