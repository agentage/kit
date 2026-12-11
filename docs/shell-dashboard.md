# @agentage/shell-dashboard in detail

The short form is the [package README](../packages/shell-dashboard/README.md). Paths are relative
to `packages/shell-dashboard/`.

The dashboard shell: one static folder that a host serves at `/`. It is the frame of the accepted
prototype (variant B; a copy is `e2e/prototype/index.html`) in React 19, styled by Tailwind v4 with the
`@agentage/components` token files (no `base.css`) and the prototype CSS as a `components` layer.

It is published on npm (`files`: `dist`). The app host program (`@agentage/apphost`) depends on it
and serves this package on both kinds: the daemon, and a cloud host whose `installation.json` names it.
The page names this package's version. The kit carries no copy of it.
The shell lists each installed extension and the items it declares; the open app can add its own list with `Region name="nav"`.

## Bundle output

`npm run build` writes `dist/`:

| Path                              | Served at              | What                                                                                        |
| --------------------------------- | ---------------------- | ------------------------------------------------------------------------------------------- |
| `dist/index.html`                 | `/` and every app page | pre-paint scripts, the import map, `<meta name="agentage-shell" content="<shell version>">` |
| `dist/shell.js`, `dist/shell.css` | `/shell/*`             | the frame                                                                                   |
| `dist/vendor/*.js`                | `/shell/vendor/*`      | one React, react-dom and `@agentage/extension/app` for the shell and every app              |

The host serves `dist/*` at `/shell/*` (one mapping, `shellFileOf` in `scripts/build.mjs`). A host finds the folder with `import.meta.resolve('@agentage/shell-dashboard/dist/index.html')`.

### Content Security Policy

`dist/index.html` carries its policy in a `<meta http-equiv="Content-Security-Policy">` tag, so every host that serves the page applies it: scripts, styles, fonts, images and connections come from the page origin only (`data:` for images and fonts), with no `unsafe-inline` and no `unsafe-eval`. The build (`scripts/csp.mjs`) adds the sha256 of each inline script, so an edit to an inline script cannot make the hash stale. An app entry, an app stylesheet or a `fetch` on another origin, or an injected `<style>` element, is refused: the browser console shows a "Content Security Policy" error and the page gets a `securitypolicyviolation` event. Set styles through `style` props (React) instead. A meta policy cannot set `frame-ancestors`; the edge sends `X-Frame-Options: DENY`.

## Regions

Apps fill four regions through `Region` of `@agentage/extension/app`: `lead`, `side`, `nav` and
`bottom` (with `title` and `count`, the shell draws the bar). The app root is `main`
(`data-region="main"`). The data APIs `setPages` and `setActions` give the shell data that it draws;
`Popup` and `PanelTab` register popups and right panel tab types (`PanelTab type="details"` is the
built-in Details tab). The shell clears all of it when the app unmounts. The shell keeps
`data-region` on `account` and `mobile-header` as test hooks only. The table "Fill the shell"
in `docs/build-an-extension.md` lists what goes where and has the grid of the three panels.

Review mode (`?regions=1`) draws an outline on each box of the grid: solid for a region or a data
API box (`data-region`, `data-api`), dashed for a shell area (`data-shell-area`). A fixed layer gives
each box one label, and a label never covers another label. The legend at the bottom right of the
center panel lists the regions and the data APIs, each filled or empty. Review mode moves nothing.

The grid rules (`src/styles/layout.css`): each panel has one header row and one body. Every area box
spans from the panel's inner edge to the next box, with one gap (`--ib-gap`) in a row. The header
boxes are one control high (`--ib`), on the same band in all three panels. The first and last box of
a header row keep the row inset as their own padding, so the controls do not move. In the desktop
app, the `window` box holds the place of the window buttons, which the desktop draws in a native
view at the top right.

## Nav and empty main

- No built-in nav row: the `nav` box holds Search, Inbox and the shell rows (Automations,
  Extensions market); the `apps` box holds one row per installed app (`agentage.app` in the
  extension's `package.json`) and, under it, the items the extension declares
  (`agentage.app.nav: [{ title, path, icon? }]`) or, for the open app with none, its `setPages`
  pages when there are 2 or more. The row link and its chevron carry `aria-expanded`; ArrowRight
  and ArrowLeft open and close the items, Enter opens the app. The open app's row is open by
  default; the choice is kept (`ag.apps.open`). Below the `apps` box, the `nav` region box shows
  only while the open app fills it. The Inbox row is shell code, not a region (on a phone, the bell in
  `mobile-header`).
- `/` opens the first nav row (lowest `order`) with the path replaced, so Back works. With no app
  row, `main` shows the components empty state: "No extensions" with the install command. The
  shell does not check access: a first row the user may not use shows its own app error card.
- Signed out: when `/shell/session` has `signIn` (a cloud app host: its auth page; the
  daemon: `/shell/sign-in`), the account region is a "Sign in" link
  to it, in the same box as the account menu (no layout shift; on a phone, the avatar). With no
  `signIn` (a daemon before kit 0.18.9), it keeps "Not signed in, run agentage setup". The
  shell keeps `signIn` only when it is an `https:` URL or a same-origin path (`/...`, never `//`
  or `/\`); on a loopback http page it also takes `http:`. Any other value is the same as no
  `signIn`.
- Sign out: when `/shell/session` names a user and has `signOut` (a cloud app host; the router
  sends `/shell/sign-out`), the account menu has a "Sign out" item. It sends `POST <signOut>`
  (same-origin, no body) and then reads the session again, so the Sign in link shows with no reload.
  The shell keeps `signOut` only as a same-origin path. The daemon sends none, so it has no item.

## What the shell gives with no extensions

With zero extensions the shell shows a welcome page. Signed out, it shows its own sign-in page and
no app, Inbox or right panel. The shell has no logs view: Logs is the `logs` extension.

| Feature                                                                        | Works alone                                                            | Needs an extension |
| ------------------------------------------------------------------------------ | ---------------------------------------------------------------------- | ------------------ |
| Search (Ctrl K): Open inbox, Open settings, Toggle sidebar, Toggle right panel | yes                                                                    | no                 |
| Inbox (left row, right panel tab, "+" menu)                                    | yes, notices only                                                      | no                 |
| Automations row                                                                | shows "not installed"                                                  | `factory`          |
| Extensions market row, Install extension                                       | shows "not installed" and the install command                          | `market`           |
| Settings: Account, Appearance, Notifications, Extensions, Hosts                | yes                                                                    | no                 |
| Settings: Usage, Tokens                                                        | partly (empty or preview text)                                         | no                 |
| Keyboard shortcuts dialog, Help menu                                           | yes (Documentation is a link)                                          | no                 |
| Account menu: Usage, Tokens, Sign out                                          | yes (Sign out needs a session `signOut`)                               | no                 |
| Account settings, account tokens links                                         | hidden                                                                 | `account`          |
| Host select (desktop), zoom                                                    | yes                                                                    | no                 |
| Logs                                                                           | no                                                                     | `logs`             |
| Sign-in page (session has no user)                                             | yes: the Sign in link is the session `signIn`, checked by `safeSignIn` | no                 |

In the demo, `?scenario=full|empty|signed-out` (or the Scenario menu of the review bar) picks the
state. The demo layer sends the same session and discovery data a real host sends.

## Side pane, right panel, bottom

`side` sits left of `main`, under the center header: 260 px, 200 to 420, splitter "Resize side
pane", size kept in `ag.side` and set before first paint (`--side-w`). It shows only while an app
puts content in it through `Region name="side"`. A toggle at the left of lead ("Hide side pane",
"Show side pane", `aria-expanded`) hides it; the choice is kept (`ag.sidepane`, class `sph` before
first paint). Below 760 px the pane is a drawer over the page: it takes focus, and Escape or a click
outside closes it with focus back on the toggle.

The right panel shows tabs: Inbox (shell) and the `PanelTab` types of the open app. The active tab
is in the URL, `?tab=<type>` or `?tab=<type>:<key>`: a reload restores it (once its type
registers), a tab the user opens pushes a history entry, so Back and Forward follow it. Tabs are at
least 96 px wide; the strip scrolls and keeps the active tab in view. The tabs of an app park while
it is closed and come back with it.

The bottom panel shows while the open app mounts `<Region name="bottom" title count>`: a 30 px bar
with the title, the count and a collapse button (`aria-expanded`); a click on the bar toggles too.
The open state is kept per app (`ag.bot.open.<app>`, class `bo` before first paint); the splitter
shows only while it is open.

## Rules the code enforces

- Tokens: only the Default theme of `@agentage/components` (`styles/tokens.css`, imported by
  `src/styles/shell.css`), dark; nothing overrides it. `frame.css` reads only the token names
  (`--color-background`, `--color-card`, `--color-accent` = hover surface,
  `--color-primary` = amber).
  The prototype copy uses the same Default dark values, so the pixel diff compares layout.
- No layout shift: the pre-paint script in `index.html` sets `--nav-full`, `--aside-w`, `--bot-h`
  and the `nh` (nav hidden), `sph` (side pane hidden) and `bo` (bottom open) classes from
  `localStorage` (`ag.nav`, `ag.side`, `ag.aside`, `ag.bot`, `ag.navh`, `ag.sidepane`,
  `ag.bot.open.<app>`) before any module.
- Splitters (`role="separator"`): drag, arrows 16 px, Shift 64 px, Home, End.
- `Ctrl+K` opens the command list (components `Command`): one line per app and "Toggle sidebar".
- `@agentage/components` modules by subpath: `command`, `dropdown-menu` (account), `icon-button`, `kbd`.

## The shell at run time

| Part                     | What                                                                                                                                                                                                                     |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `src/host/feeds.ts`      | `GET /.well-known/agentage-host.json` (rows with `app`) and `GET /shell/session`, again on each `/shell/events` event: `extensions`, `session`; `app { id, entry, css }` swaps the entry of one row                      |
| `src/route/router.ts`    | `/` opens the first app, `/{id}/{page...}` an app, else "Not found"; the history API with back and forward; the right panel tab is one reserved key in the query (`?tab=details`, `?tab=inbox`, `?tab=history:a.md`)     |
| `src/loader/*`           | imports the row's hashed entry, links its css, renders the default export in `AppContext` inside an error boundary keyed by the entry: a new build remounts the root, `useAppState` values stay (one store for the page) |
| `src/notices/*`          | `notify()` adds a toast (role `status`) for 5 s; the Inbox row in the `nav` box counts them; `?tab=inbox` lists them in the right panel                                                                                  |
| `src/host/local-host.ts` | the local adapter: `/api/{id}{path}`, no token, scopes `{id}:read`, `{id}:write`, `{id}:admin`; host `kind: local`, `url` = the page origin                                                                              |

The primary extension of a cloud host (D5) is a shell concern: a host with a shell names one
primary extension. That extension overrides the default place of an app: its pages are at `/` and
`/<page>`, and its api part answers the files at `/`. A host with no primary behaves as before.
The dashboard shell reads no primary: `/` opens the first app as before, and the cloud host never
names a primary for it.

An app that leaves the list while its page is open shows "<Title> was removed". Nav icons are a fixed
set of lucide names (`src/route/app-icon.tsx`; all of lucide would be 800 KB or 4700 chunk files); a
name outside it shows `box`.

## Tests

`npm run test:e2e -w @agentage/shell-dashboard` builds `dist-e2e/` with a fixture page (the frame
filled like the prototype) and three lab apps (`e2e/apps/`: probe, fixture with a side list, throws)
behind a stand-in of the daemon routes (`e2e/lab-daemon.mjs`). It serves the fixture beside a copy of
the prototype (`e2e/prototype/index.html`, a neutral account name), and checks at 1280 and 400 px: the pixel difference, axe WCAG A and AA,
CLS 0 after a reload, the keys and the phone layout; then the apps: api, notify, the Details tab, an error
card, not found (404), a live rebuild with state kept and no page reload, remove and add, app panes
kept across a reload. Screenshots and `diff-<width>.json` land in
`shots/`.
