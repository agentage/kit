# @agentage/shell-docs

The agentage docs shell: one static folder that an app host serves at `/`. It opens the first app
row at `/` and mounts the open app in a frame: a top bar (section links, search, account), a left
navbar and the `side`, `lead`, `main`, `aside` and `bottom` regions. The drawer for narrow screens
comes in a later change of this package.

The app gives the navbar its groups with `setNav(groups)`; the search field writes `?q=` and the
shell filters the items by title. With more than one app row the navbar shows an app switcher above
the `side` region.

A host finds the folder like this and serves `dist/*` at `/shell/*`:

```ts
const page = import.meta.resolve('@agentage/shell-docs/dist/index.html');
```

The shell shares its host, loader, router and notices code with the dashboard shell through the
private `@agentage/shell-core` and is built from `@agentage/components` and `lucide-react`, in one
dark theme. The page carries its own Content-Security-Policy, as the dashboard shell does.

License: MIT
