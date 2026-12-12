# @agentage/shell-docs

The agentage docs shell: one static folder that an app host serves at `/`. It is a docs-style frame
for one app, or for several: a top bar with the section tabs and a search field, a left navbar, the
open app, and a right column. Under 1280 px the right column goes under the page; under 1024 px the
navbar is a drawer behind a menu button in the top bar and the section tabs get their own row.

A host finds the folder like this and serves `dist/*` at `/shell/*`:

```ts
const page = import.meta.resolve('@agentage/shell-docs/dist/index.html');
```

The left navigation comes from the manifest: `agentage.app.nav` of the open app, in discovery. An entry is a page (`{ title, path }`) or a group (`{ title, items: [{ title, path }] }`, one level; at most 40 entries and 100 items in a group). The shell draws each group as a row with a chevron and its pages one level in, in the dashboard row look (`NavList` and `NavItem` of `@agentage/components`: 30 px rows, 13.5 px text, 7 px radius, 14 px a level). The group of the open page is open on load; the other groups keep the state of the user per app in `localStorage` (`ag.docs.nav.<id>`). The open page is the row with `aria-current="page"`. On the primary extension, a path that the list does not declare shows the shell's not found page (the root page always opens). An app can declare pages that have no navigation row in `agentage.app.pages` (paths with a leading `/`, a final `/*` allows every path below it). With that key (an empty list too) the known pages are the root, the nav paths and the `pages` entries, for any app; any other path shows the not found page, and the app host answers it with status 404. With no key the rule above holds.

```json
"agentage": { "app": { "title": "Docs", "nav": [
  { "title": "Get started", "items": [{ "title": "Overview", "path": "" }, { "title": "MCP server", "path": "mcp-server" }] }
] } }
```

What the app gives the shell, through `@agentage/extension/app`:

- `setPages(pages)`: the section tabs. The active tab is the longest page path above the open page.
- `setActions(items)`: the page commands at the right side of the top bar (pinned items with an
  icon as buttons, the rest in "..."). Up to 640 px the top bar hides them and each link action (`href`) is a labeled row with its icon at the bottom of the navigation drawer.
- `Region` names `side` (at the top of the navbar), `nav` (the app's own navigation list, below
  `side`), `lead` (a thin row above the content) and `bottom`. The docs shell has no right panel.
- The brand is two links: the logo and "Agentage" go to the main site (the optional `site` origin of the host document, else `https://agentage.io`; same tab), the site name goes to the start page of the open app inside the shell (`/` on the primary app, else `/<id>`).
- The shell draws "On this page" (the `Outline` of the library) in the right column from the `h2` and `h3` of the content that have an id, or sit in a section that has one. It shows from 1280 px and from 2 headings.
- The search field writes `?q=`; the shell filters the navigation groups by it, and the app can read `route.query.q` to filter its own content.

The shell shares its host, loader, router and notices code with the dashboard shell through the
private `@agentage/shell-core` and is built from `@agentage/components` and `lucide-react`, in one
dark theme. The page carries its own Content-Security-Policy, as the dashboard shell does.

Since 0.2.0 the shell has the top bar, the navbar, the drawer and the narrow layout (0.1.0 was the bare frame).

Since 0.3.0 the shell reads the `primary` field of the host document: the row that it names is open at `/`, and its links use the bare form.

Since 0.4.0 the docs shell has a left navigation from the manifest with library rows, a docs outline, top bar actions and two brand links, and it uses the `@agentage/components` 0.27 components.

Since 0.4.2 the menu button of the top bar at phone width is centred on the logo and is a 40 px tap target.

Since 0.3.1 the route that the shell gives the app keeps its identity between renders: an app that sets the nav in an effect on the shell no longer restarts it on every render of the shell.

Since 0.3.2 the drawer works again below 1024 px: the narrow layout block sits outside the cascade layers, so the `flex`, `h-screen` and `w-full` utilities that the navbar component carries (and that an app sheet can carry too) no longer keep the full width column on the page and stretch the drawer.

Since 0.4.1 the link actions of the top bar are reachable in the drawer at phone width, the outline jump rule is outside the CSS layers, and a client move to a path outside `agentage.app.pages` shows the not found page.

## The primary extension of the host

A host with a shell names one primary extension. That extension overrides the default place of an
app: its pages are at `/` and `/<page>`, and its api part answers the files at `/`. A host with no
primary behaves as before. The shell reads the `primary` field of the host document: the row that
it names is open at `/` and at every name of no other app, its brand link is `/`, and its section
links, navbar and `navigate(page)` use the bare form (`/connect`, `/` on its home). A link of
another app keeps the `/{id}/...` form, and `/` on a host with no primary still opens the first
app row.

License: MIT
