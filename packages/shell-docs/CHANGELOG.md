# Changes of `@agentage/shell-docs`

What a user of the package sees, by version. A version with no note is not listed. The [releases](https://github.com/agentage/kit/releases) list every commit.

## 0.4.7

- Internal changes only.

## 0.4.6

- Recover when a shell file is refused.

## 0.4.5

- Every shell page has a way on or home.
- One look for the welcome, not found, removed and off pages.
- sign-in providers in the signed-out session.

## 0.4.4

- Internal changes only.

## 0.4.3

- Name the sibling hosts in installation.json.
- Name the preferences path in installation.json.
- Store and apply the user's order of the apps group.
- Switch between Platform and Admin beside the logo.
- Host title right of the logo.
- useAppPreferences and the marketplace switches.
- Hide the nav rows the user switched off.
- The manifest key app.shell for the switches api.
- A preferences client of the shell, read once.
- An extension declares its icon and color.

## 0.4.2

- The menu button of the top bar at phone width is centred on the logo and is a 40 px tap target.

## 0.4.1

- The link actions of the top bar are reachable in the drawer at phone width, the outline jump rule is outside the CSS layers, and a client move to a path outside `agentage.app.pages` shows the not found page.

## 0.4.0

- The docs shell has a left navigation from the manifest with library rows, a docs outline, top bar actions and two brand links, and it uses the `@agentage/components` 0.27 components.

## 0.3.2

- The drawer works again below 1024 px: the narrow layout block sits outside the cascade layers, so the `flex`, `h-screen` and `w-full` utilities that the navbar component carries (and that an app sheet can carry too) no longer keep the full width column on the page and stretch the drawer.

## 0.3.1

- The route that the shell gives the app keeps its identity between renders: an app that sets the nav in an effect on the shell no longer restarts it on every render of the shell.

## 0.3.0

- The shell reads the `primary` field of the host document: the row that it names is open at `/`, and its links use the bare form.

## 0.2.0

- The shell has the top bar, the navbar, the drawer and the narrow layout (0.1.0 was the bare frame).
