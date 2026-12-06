# @agentage/shell-docs

The agentage docs shell: one static folder that an app host serves at `/`. It opens the first app
row at `/` and mounts the open app in a frame. The frame has the `lead`, `main`, `aside` and `bottom`
regions. The top bar, the left navbar and the drawer come in later changes of this package.

A host finds the folder like this and serves `dist/*` at `/shell/*`:

```ts
const page = import.meta.resolve('@agentage/shell-docs/dist/index.html');
```

The shell shares its host, loader, router and notices code with the dashboard shell through the
private `@agentage/shell-core` and is built from `@agentage/components` and `lucide-react`, in one
dark theme. The page carries its own Content-Security-Policy, as the dashboard shell does.

License: MIT
