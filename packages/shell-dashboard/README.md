# @agentage/shell-dashboard

![agentage kit: your code uses the kit and runs on an app host](https://github.com/agentage/kit/raw/master/docs/banner.svg)

The agentage dashboard shell: one static folder that an app host serves at `/`. It shows the nav,
one row per installed app, and the open app. You do not install it yourself: `@agentage/apphost`
depends on it and serves it, on your machine and in a cloud.

```bash
npm install @agentage/shell-dashboard
```

A host finds the folder like this and serves `dist/*` at `/shell/*`:

```ts
const page = import.meta.resolve('@agentage/shell-dashboard/dist/index.html');
```

An app reaches the shell through `@agentage/extension/app` (`useAppShell`, `Region`, `Popup`, `PanelTab`).

Since 0.5.0 the shell is built on `@agentage/components` (^0.22 since 0.6.2), not on `@agentage/design-system`. Since 0.6.3 the page has no sideways overflow while the aside is closed. Since 0.6.4 the shell takes its chrome from a shared core.

- The bundle, the Content Security Policy, the regions, the nav and the tests:
  [docs/shell-dashboard.md](https://github.com/agentage/kit/blob/master/docs/shell-dashboard.md).
- The whole kit: the [kit README](https://github.com/agentage/kit#readme).

License: MIT
