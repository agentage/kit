# Changes of `@agentage/shell-dashboard`

What a user of the package sees, by version. A version with no note is not listed. The [releases](https://github.com/agentage/kit/releases) list every commit.

## 0.7.16

- Draw the head of the popup window on the desktop.

## 0.7.15

- The desktop opens the settings in an OS window.

## 0.7.14

- The shell version is in the account menu, not at the bottom.
- Root font 16 px, so rem tokens have their documented size.
- The sign-in form is on the right on a wide screen.
- Reset order is in a menu of the Apps header.

## 0.7.13

- Recover when a shell file is refused.
- Browser sign-in from the desktop on a cloud host.

## 0.7.12

- Every shell page has a way on or home.
- One look for the welcome, not found, removed and off pages.
- The desktop waits for the browser sign-in.
- The signed-out page takes the whole window.
- The page frame of the new signed-out page.
- The picture and the frame parts of the signed-out page.
- The body of the new signed-out page.
- sign-in providers in the signed-out session.

## 0.7.11

- Internal changes only.

## 0.7.10

- The title of the actions bar is the only `h1` of the shell. An app renders no `h1` and starts its headings at `h2` (`docs/shell-dashboard.md`).

## 0.7.9

- With one tab type the "+" of the panel opens it with no menu. Share shows a toast with the result.
- The shell reads the path of the user preferences and the hosts of the "Switch view" select from the host (`docs/shell-dashboard.md`). With no `hosts` in `/shell/session` it shows no switch.

## 0.7.8

- The app menu has four more icons: `list-checks`, `funnel`, `git-pull-request` and `badge-check`.

## 0.7.7

- The user can reorder the apps in the left panel (drag, or Alt+Arrow on a focused row); the shell stores the order and applies it on the next visit.

## 0.7.6

- The icon of an app row shows in the colour of its extension (manifest `color`) at 18 px.

## 0.7.5

- An admin (`user.role` of `/shell/session`) on the cloud host `platform` or `admin` gets a "Switch view" select of the two in place of the host name; it opens the root of the other host. Everyone else sees the name as before.

## 0.7.4

- A cloud host shows its name right of the logo, in the nav head and the phone top bar: `host` of the host document with a capital first letter, such as "Admin" or "Platform". The daemon shows none.

## 0.7.3

- The shell reads `/api/platform/preferences` once and hides the apps that the user switched off. A host with no preferences api shows every app as before.

## 0.7.2

- The Hosts section of the settings and the Hosts button of the nav foot show in the desktop app only.

## 0.7.1

- A row of the navigation drawer on a phone takes a tap, and the account name fits in its popover.

## 0.7.0

- The shell has three panels (tabs, account popover, settings), the app API is smaller (`setMenu` replaces the menu region), and `agentage.app.nav` items take groups, a meta hint and a depth. This is a breaking change for an app that used the old nav and aside regions.

## 0.5.0

- The shell is built on `@agentage/components` (^0.22 since 0.6.2), not on `@agentage/design-system`. Since 0.6.3 the page has no sideways overflow while the aside is closed. Since 0.6.4 the shell takes its chrome from a shared core.
