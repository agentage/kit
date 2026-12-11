# @agentage/shell-docs

The agentage docs shell: one static folder that an app host serves at `/`. It is a docs-style frame
for one app, or for several: a top bar with the section tabs and a search field, a left navbar, the
open app, and a right column. Under 1280 px the right column goes under the page; under 1024 px the
navbar is a drawer behind a menu button in the top bar and the section tabs get their own row.

A host finds the folder like this and serves `dist/*` at `/shell/*`:

```ts
const page = import.meta.resolve('@agentage/shell-docs/dist/index.html');
```

What the app gives the shell, through `@agentage/extension/app`:

- `setPages(pages)`: the section tabs. The active tab is the longest page path above the open page.
- `setActions(items)`: the page commands at the right side of the top bar (pinned items with an
  icon as buttons, the rest in "...").
- `Region` names `side` (at the top of the navbar), `nav` (the app's own navigation list, below
  `side`), `lead` (a thin row above the content) and `bottom`. The docs shell has no right panel.
- The search field writes `?q=`; the app reads `route.query.q` and filters its own `nav` list.

The shell shares its host, loader, router and notices code with the dashboard shell through the
private `@agentage/shell-core` and is built from `@agentage/components` and `lucide-react`, in one
dark theme. The page carries its own Content-Security-Policy, as the dashboard shell does.

Since 0.2.0 the shell has the top bar, the navbar, the drawer and the narrow layout (0.1.0 was the bare frame).

Since 0.3.0 the shell reads the `primary` field of the host document: the row that it names is open at `/`, and its links use the bare form.

Since 0.3.1 the route that the shell gives the app keeps its identity between renders: an app that sets the nav in an effect on the shell no longer restarts it on every render of the shell.

Since 0.3.2 the drawer works again below 1024 px: the narrow layout block sits outside the cascade layers, so the `flex`, `h-screen` and `w-full` utilities that the navbar component carries (and that an app sheet can carry too) no longer keep the full width column on the page and stretch the drawer.

## The primary extension of the host

A host with a shell names one primary extension. That extension overrides the default place of an
app: its pages are at `/` and `/<page>`, and its api part answers the files at `/`. A host with no
primary behaves as before. The shell reads the `primary` field of the host document: the row that
it names is open at `/` and at every name of no other app, its brand link is `/`, and its section
links, navbar and `navigate(page)` use the bare form (`/connect`, `/` on its home). A link of
another app keeps the `/{id}/...` form, and `/` on a host with no primary still opens the first
app row.

License: MIT
