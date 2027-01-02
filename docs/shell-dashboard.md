# @agentage/shell-dashboard in detail

The short form is the [package README](../packages/shell-dashboard/README.md). Paths are relative
to `packages/shell-dashboard/`.

The dashboard shell: one static folder that a host serves at `/`. It is the frame of the accepted
three-panel layout in React 19, styled by Tailwind v4 with the `@agentage/components` token files
(no `base.css`) and the frame CSS as a `components` layer.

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

`dist/index.html` carries its policy in a `<meta http-equiv="Content-Security-Policy">` tag, so every host that serves the page applies it: scripts, styles, fonts, images and connections come from the page origin only (`data:` for images and fonts), with no `unsafe-inline` and no `unsafe-eval`.

The build (`scripts/csp.mjs`) adds the sha256 of each inline script, so an edit to an inline script cannot make the hash stale.

An app entry, an app stylesheet or a `fetch` on another origin, or an injected `<style>` element, is refused: the browser console shows a "Content Security Policy" error and the page gets a `securitypolicyviolation` event. Set styles through `style` props (React) instead.

A meta policy cannot set `frame-ancestors`; the edge sends `X-Frame-Options: DENY`.

## Regions

Apps fill four regions through `Region` of `@agentage/extension/app`: `lead`, `side`, `nav` and
`bottom` (with `title` and `count`, the shell draws the bar). The app root is `main`
(`data-region="main"`). The data APIs `setPages` and `setActions` give the shell data that it draws;
`Popup` and `PanelTab` register popups and right panel tab types (`PanelTab type="details"` is the
built-in Details tab). The shell clears all of it when the app unmounts. The shell keeps
`data-region` on `account` and `mobile-header` as test hooks only. The table "Fill the shell"
in `docs/build-an-extension.md` lists what goes where and has the grid of the three panels.

Each box of the grid carries its name: `data-region` or `data-api` for a box the app fills,
`data-shell-area` for a shell area. Tests, the grid checks and the grid picture read them.

The `title` box is the only `h1` of the shell: the current page, else the app. The shell owns the
`h1`: an app renders none and starts its headings at `h2`.

The grid rules (`src/styles/layout.css`): each panel has one header row and one body. Every area box
spans from the panel's inner edge to the next box, with one gap (`--ib-gap`) in a row. The header
boxes are one control high (`--ib`), on the same band in all three panels. The first and last box of
a header row keep the row inset as their own padding, so the controls do not move. In the desktop
app, the `window` box holds the place of the window buttons, which the desktop draws in a native
view at the top right.

## Nav and empty main

- Host title: on a cloud host, a quiet badge right of the logo names the host. It is `host` of the
  host document with a capital first letter ("Admin", "Platform"), also in the phone top bar. The
  daemon (`kind: local`) shows none. The space beside the logo is free, so it shifts nothing.
- Host switch: when `/shell/session` names `hosts` (only for an admin, on a cloud host with the key
  `shell.hosts`), the title is a select "Switch view" with those hosts, the open host selected.
  Another option goes to the root of that sibling host: this page's host name with its first label
  swapped (`platform.<domain>` and `admin.<domain>`), same protocol and port. On each cloud host the
  badge keeps its box hidden until the session is read, so the name does not change later.
  - The shell takes two or more distinct host names with this host in the list. Any other value, or
    no `hosts`, shows the badge.
- No built-in nav row: the `search` box holds Search only. The `pinned` box (shown only when one
  exists) holds the rows of the extensions with `agentage.app.pinned: true`, with no heading, by
  `order`, then title; a host uses it for its preinstalled extensions (an inbox, automations, the
  extensions market). The `apps` box holds one row per other installed app (`agentage.app` in the
  extension's `package.json`) and, under it, the items the extension declares
  (`agentage.app.nav: [{ title, path, icon? }]`, or a group `{ title, items: [...] }` that shows as a row with a chevron and its items one level in; at most 40 entries and 100 items in a group) or, for the open app with none, its `setPages`
  pages when there are 2 or more. The row link and its chevron carry `aria-expanded`; ArrowRight
  and ArrowLeft open and close the items, Enter opens the app. The open app's row is open by
  default; the choice is kept (`ag.apps.open`). Below the `apps` box, the `nav` region box shows
  only while the open app fills it.
- `/` opens the app with the lowest `order` (pinned or not) with the path replaced, so Back works.
  With no app row, `main` shows the welcome page: the install command of the first extension
  (`agentage extension install market`) with a copy button, "Reload", and the docs link. A path that no
  installed app answers is "Not found", with the list of the user's apps. Not found, a removed app and a switched-off app
  always have "Go to the start page" (`/`). A host that gives no apps for 8 seconds shows "Try again". The
  shell does not check access: a first row the user may not use shows its own app error card.
- A file of the shell (`/shell/*`) that is refused: an inline script of `index.html` loads the page
  again after 3 seconds, one time for each tab until a load is good. If a file is refused again, a
  page with `data-page="not-loaded"` shows "Try again" and "Go to the start page". It uses no file
  of the shell, and both shells have it (`packages/shell-core/src/boot/`).
- Signed out: the sign-in page takes the whole window, with no frame around it. Its root has
  `data-page="sign-in"` and its main link has `data-sign-in`. It follows `/shell/session`:
  - a cloud host: one link per row of `providers`, then "Continue with email" to `signIn` (the auth
    page of the host). With no `providers`: one "Continue" link to `signIn`.
  - the daemon in a browser: the command `agentage setup` with a copy button.
  - the desktop window: one link to `signIn` (the daemon: `/shell/sign-in`), a button that changes
    the host, and the host select. It shows no provider links, because they would leave the window.
  - the desktop window after a click on that link: a waiting page until the session has a user, or for
    5 minutes. A desktop of version 0.2.3 or newer gets two links there, `/shell/sign-in?do=again`
    and `/shell/sign-in?do=cancel`; an older one gets "Back", which only changes the page.
  - the desktop window of version 0.3.0 or newer on a cloud host: the main link is `/shell/sign-in`
    there too, and the waiting page follows, with no time limit of its own. The desktop runs the
    sign-in in the system browser and loads the page again at the end. The hash tells a run that did
    not sign in: `#sign-in=ended`, `#sign-in=failed` (both an alert, and a link to `signIn` in the
    window) or `#sign-in=cancelled` (a note). An older desktop gets the link to `signIn`.
  - no answer, or no `signIn`: an alert and "Try again", with a link to the main site in a browser, or
    a button that changes the host on the desktop. With no session, the address of the page tells the
    kind of the host: loopback is the daemon.
  - On a cloud host in a browser the mark links to the main site.
  - The Memory picture shows from 900 px, only when the host lists the extension `memory`.
  - From 1024 px the sign-in column is in the right half. The Memory picture or the big mark is on the left.
- The shell keeps `signIn` only when it is an `https:` URL or a same-origin path (`/...`, never `//`
  or `/\`); on a loopback http page it also takes `http:`. Any other value is the same as no
  `signIn`.
  When the link has an auth `next` on this origin, the shell sets it to the open page, so the
  user comes back to the same page after the sign-in. A link with no `next` (the daemon) stays.
  A signed-out cloud session may also have `providers`, one link per sign-in provider. The shell keeps
  a row with a known id and a link that passes the rule above, and sets its `redirect` in the same way.
- Sign out: when `/shell/session` names a user and has `signOut`, the account menu has a "Sign out"
  item. It sends `POST <signOut>` (same-origin, no body) and then reads the session again, so the
  sign-in page shows with no reload. The shell keeps `signOut` only as a same-origin path. A cloud
  app host sends `/shell/sign-out`. The daemon sends it only when its caller passes the `signOut`
  option ([daemon.md](daemon.md)). With no `signOut` the account is plain text (the name), not a
  menu. The shell version is in the head of the account menu.
- Session kind: signed in, the account area shows `Local` (the daemon) or `Cloud` beside the name.
  It comes from `host.kind` of `/shell/session`; an unknown kind shows no label. The account menu,
  the plain account and the phone avatar name it too. The sign-in page names the session that it asks for.

## What the shell gives with no extensions

The shell owns only the frame. Everything else comes from extensions, some of them preinstalled on
a host. With zero extensions the shell shows a welcome page; signed out, its own sign-in page.

| Feature                                                          | Owner                                                             |
| ---------------------------------------------------------------- | ----------------------------------------------------------------- |
| Host select (desktop), Back, Forward, Hide sidebar               | shell                                                             |
| Search (Ctrl K): Go to each app, Open settings, toggles          | shell; "Toggle right panel" only when the open app has a tab type |
| Apps list, pinned group                                          | shell draws them; the rows come from extensions                   |
| Settings: Appearance (zoom), Keyboard shortcuts, Hosts (desktop) | shell                                                             |
| Settings: Extensions group                                       | one entry per extension with `agentage.app.settings`              |
| Account: name, shell version, Sign out, Sign in                  | shell (from the session)                                          |
| Welcome page, Not found, removed app, sign-in page               | shell                                                             |
| Toasts of `notify`                                               | shell (5 s, no history)                                           |
| Right panel, its toggle and "+"                                  | shell frame; shown only when the open app has a `PanelTab` type   |
| Share: copies the page link, then a toast with the result        | shell                                                             |
| Inbox, Automations, Extensions market, Account, Logs             | extensions: `inbox`, `factory`, `market`, `account`, `logs`       |

Demo mode is on when the server writes `<meta name="agentage-demo">` into the page, or on a loopback
origin (`localhost`, `127.0.0.1`, `[::1]`) with `?demo=1`. Any other origin ignores `?demo=1`.
In the demo, `?scenario=full|preinstalled|empty|signed-out` picks the state; `preinstalled` has only
the extensions a host installs with the shell (inbox, factory, market, account). The demo layer
sends the same session and discovery data a real host sends.

## Preferences and switched-off apps

- Signed in on a cloud host, the shell sends one `GET <preferences>?limit=200` (no app header, 4 s time-out). The path is `preferences` of `/shell/session`; a host that names none gets `/api/platform/preferences`. Until it settles (at most 4 s) the left panel is pending and the open app waits, so no row shows and then goes. A local or hybrid host sends nothing: the daemon has no preferences route.
- Any failure (404 with no remote row, 401, 5xx, a time-out, a body that is not the list) shows every row, with no error and no second read. Nothing is written before a read succeeded.
- The shell document `shell` holds `{ "enabled": { "<id>": false } }`. Such a row leaves the nav, the command list and the `/` redirect. Its URL shows "<Title> is off for you" with a link to the manager, not the app.
  - An id with no entry is on. The row with `app.shell: ["extensions"]` in the host document is never hidden, and only that app gets `useAppShell().extensions`. The host serves `app.shell` only for an id that the manifest lets ask for it ([manifest.md](manifest.md)).
  - With no such row installed the choices hide nothing, because this shell would have no way back.
- Each app gets its own document through `useAppPreferences()` (`packages/shell-core/src/host/preference-ports.ts`).

## Popup windows on the desktop

On the desktop, Settings opens in an OS window. `WINDOWED` in `src/frame/dialogs.tsx` names the
popups that do this. In a browser, and for every other popup, the dialog is in the page.

- The shell calls `window.open('about:blank', 'agentage-popup', 'popup=yes,width=<w>,height=<h>')`.
  The answer `null` (desktop 0.3.0 and older) shows the dialog in the page.
  A second request focuses the open window: the shell never calls `window.open` again while it is open.
- The desktop gives a blank child window of the same origin with a native frame. It denies each
  navigation of the child and each window that the child opens.
- When the user agent has the token `agentage-popup/overlay`, the shell adds `,chrome=overlay` to the
  features. The desktop sends that token only in its overlay chrome. It then gives a window with no
  title bar. It draws the window controls in a block of 110 x 40 window px at the top right.
- In that window the shell draws the head of the dialog: the title, with no close button. The head moves
  the window. It keeps the block of the window controls free (`.desk-reserve`).
  The popup has a border of 1 px there, because a window with no frame has no visible edge.
- Without the token, the window has its native frame and the shell draws no head.
- The shell owns the child document: the title, the style sheets and the body, a React portal. The state
  stays in the main page.
- The classes, the inline style and the `data-*` attributes of `<html>` follow the main page. The
  class `desktop` stays only in a window with the head. Without it, the child has no drag region.
- The popup closes when the person closes the window. The window closes when the popup closes (Escape,
  another popup) or when the main page leaves.
- A popup with a select, a menu or a tooltip stays in the page: that layer opens in the main document.

## App order

- The user changes the order of the "Apps" group: drag a row (or its grip, which shows on hover or focus), or press Alt+ArrowUp or Alt+ArrowDown on a row. A polite status line tells the new place. When the order is not the default, the group head has an "Apps options" menu with "Reset order". Pinned rows keep their places.
- On a cloud host the order is in the shell document, per host: `{ "order": { "<host>": ["<id>", ...] } }`, written with the other keys kept and not tied to the switches manager. On a local or hybrid host, and while the preferences are not read, it is in localStorage `ag.apps.order`.
- Stored ids come first, then the other apps in the default sort; unknown ids are ignored, and an empty list is the default sort. `/`, the nav and the command list follow this order (`packages/shell-core/src/host/app-order.ts`).

## Side pane, right panel, bottom

`side` sits left of `main`, under the center header: 260 px, 200 to 420, splitter "Resize side
pane", size kept in `ag.side` and set before first paint (`--side-w`). It shows only while an app
puts content in it through `Region name="side"`. A toggle at the left of lead ("Hide side pane",
"Show side pane", `aria-expanded`) hides it; the choice is kept (`ag.sidepane`, class `sph` before
first paint). Below 760 px the pane is a drawer over the page: it takes focus, and Escape or a click
outside closes it with focus back on the toggle.

The right panel shows the tabs of the `PanelTab` types of the open app; the shell has no tab of its
own, so with no type and no open tab the panel, its toggle and "+" are not shown. With two or more
types "+" opens a menu of them. With one type there is no menu: "+" is "Open <title>", and it is
not shown while that tab is open. The active tab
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
  `src/styles/shell.css`), dark; the colours are not overridden. The root font is 16 px, so each
  `rem` size of the library and of an app sheet has its documented size (`text-ui` 13 px, `p-4`
  16 px, an `md` control 32 px); the text of the page itself is 14 px (`body`). `frame.css` reads
  only the token names (`--color-background`, `--color-card`, `--color-accent` = hover surface,
  `--color-primary` = amber).
- No layout shift: the pre-paint script in `index.html` sets `--nav-full`, `--aside-w`, `--bot-h`
  and the `nh` (nav hidden), `sph` (side pane hidden) and `bo` (bottom open) classes from
  `localStorage` (`ag.nav`, `ag.side`, `ag.aside`, `ag.bot`, `ag.navh`, `ag.sidepane`,
  `ag.bot.open.<app>`) before any module.
- Splitters (`role="separator"`): drag, arrows 16 px, Shift 64 px, Home, End.
- `Ctrl+K` opens the command list (components `Command`): one line per app and "Toggle sidebar".
- `@agentage/components` modules by subpath: `command`, `dropdown-menu` (account), `icon-button` (every frame icon button but the dialog close), `kbd`.

## The shell at run time

| Part                         | What                                                                                                                                                                                                                     |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `src/host/feeds.ts`          | `GET /.well-known/agentage-host.json` (rows with `app`) and `GET /shell/session`, again on each `/shell/events` event: `extensions`, `session`; `app { id, entry, css }` swaps the entry of one row                      |
| `src/route/router.ts`        | `/` opens the first app, `/{id}/{page...}` an app, else "Not found"; the history API with back and forward; the right panel tab is one reserved key in the query (`?tab=details`, `?tab=history:a.md`)                   |
| `src/loader/*`               | imports the row's hashed entry, links its css, renders the default export in `AppContext` inside an error boundary keyed by the entry: a new build remounts the root, `useAppState` values stay (one store for the page) |
| `src/notices/*`              | `notify()` adds a toast (role `status`) for 5 s; the shell keeps no history (an inbox is an extension)                                                                                                                   |
| `src/host/host-adapter.ts`   | one adapter for each `HostKind` (`hostKindOf`; unknown: no app): `/api/{id}{path}`, no token; local and hybrid: scopes `{id}:read`, `{id}:write`, `{id}:admin`; cloud: none; `url` = the page origin                     |
| `src/host/session-access.ts` | the session read once for the account area and every adapter: the user, the sign-in link back to this page, `signIn`, `signOut`, one session read for a burst of 401s                                                    |
| `src/frame/view.ts`          | `platform` (`web`, `desktop`) and the live `layout` (`phone` below 760 px, `narrow` below 1100 px after the zoom); the dashboard sets the `desktop` class from it                                                        |

The primary extension of a cloud host is a shell concern: a host with a shell names one
primary extension. That extension overrides the default place of an app: its pages are at `/` and
`/<page>`, and its api part answers the files at `/`. A host with no primary behaves as before.
The dashboard shell reads no primary: `/` opens the first app as before, and the cloud host never
names a primary for it.

An app that leaves the list while its page is open shows "<Title> is no longer on this host" and the other apps. Nav icons are a fixed
set of lucide names (`src/route/app-icon.tsx`; all of lucide would be 800 KB or 4700 chunk files); a
name outside it shows `box`.

## Tests

`npm run test:e2e -w @agentage/shell-dashboard` builds `dist-e2e/` with a fixture page (the frame
filled like a real host) and three lab apps (`e2e/apps/`: probe, fixture with a side list, throws)
behind a stand-in of the daemon routes (`e2e/lab-daemon.mjs`). It checks at 1280 and 400 px: axe WCAG A and AA,
CLS 0 after a reload, the keys and the phone layout; then the apps: api, notify, the Details tab, an error
card, not found (404), a live rebuild with state kept and no page reload, remove and add. Screenshots land in
`shots/`.
