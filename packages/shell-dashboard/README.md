# @agentage/shell-dashboard

![agentage kit: your code uses the kit and runs on an app host](https://github.com/agentage/kit/raw/master/docs/banner.svg)

The agentage dashboard shell: one static folder that an app host serves at `/`. It shows the nav,
one row per installed app, and the open app. You do not install it yourself: `@agentage/apphost`
depends on it and serves it, on your machine and in a cloud.

## The shell grid

![The shell grid: three panels; solid boxes are places the app fills, dashed boxes are shell areas](https://github.com/agentage/kit/raw/master/packages/shell-dashboard/docs/shell-grid.svg)

A solid box is a place that the app fills, with a `Region`, a `PanelTab`, a `Popup` or a call such as `setActions`. A dashed box is a shell area: the shell owns it and the app does not change it. To fill the places, read "Fill the shell" in [docs/build-an-extension.md](https://github.com/agentage/kit/blob/master/docs/build-an-extension.md#fill-the-shell).

```bash
npm install @agentage/shell-dashboard
```

A host finds the folder like this and serves `dist/*` at `/shell/*`:

```ts
const page = import.meta.resolve('@agentage/shell-dashboard/dist/index.html');
```

An app reaches the shell through `@agentage/extension/app` (`useAppShell`, `Region`, `Popup`, `PanelTab`).

Since 0.7.0 the shell has three panels (tabs, account popover, settings), the app API is smaller (`setMenu` replaces the menu region), and `agentage.app.nav` items take groups, a meta hint and a depth. This is a breaking change for an app that used the old nav and aside regions.

Since 0.7.1 a row of the navigation drawer on a phone takes a tap, and the account name fits in its popover.

Since 0.7.8 the app menu has four more icons: `list-checks`, `funnel`, `git-pull-request` and `badge-check`.

Since 0.7.7 the user can reorder the apps in the left panel (drag, or Alt+Arrow on a focused row); the shell stores the order and applies it on the next visit.

Since 0.7.6 the icon of an app row shows in the colour of its extension (manifest `color`) at 18 px.

Since 0.7.5 an admin (`user.role` of `/shell/session`) on the cloud host `platform` or `admin` gets a "Switch view" select of the two in place of the host name; it opens the root of the other host. Everyone else sees the name as before.

Since 0.7.4 a cloud host shows its name right of the logo, in the nav head and the phone top bar: `host` of the host document with a capital first letter, such as "Admin" or "Platform". The daemon shows none.

Since 0.7.3 the shell reads `/api/platform/preferences` once and hides the apps that the user switched off. A host with no preferences api shows every app as before.

Since 0.7.2 the Hosts section of the settings and the Hosts button of the nav foot show in the desktop app only.

Since 0.5.0 the shell is built on `@agentage/components` (^0.22 since 0.6.2), not on `@agentage/design-system`. Since 0.6.3 the page has no sideways overflow while the aside is closed. Since 0.6.4 the shell takes its chrome from a shared core.

- The bundle, the Content Security Policy, the regions, the nav and the tests:
  [docs/shell-dashboard.md](https://github.com/agentage/kit/blob/master/docs/shell-dashboard.md).
- The whole kit: the [kit README](https://github.com/agentage/kit#readme).

License: MIT
