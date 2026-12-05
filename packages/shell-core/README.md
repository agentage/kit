# @agentage/shell-core

This workspace (`packages/shell-core`, private) is the source that each shell package shares. It is
never published: a shell build (esbuild) bundles it into the shell page, as it bundles the shell's
own `src/`. The exports point to the TypeScript source, so there is no build step.

A shell is a built page that an app host serves at `/` (`@agentage/shell-dashboard` today). The
shell gives the frame; the core gives the parts that do not depend on a frame.

## The parts

| Import                              | What                                                                                                                                                                                                                        |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@agentage/shell-core`              | the host contract types, `useHostFeeds`, sign-in and sign-out; `AppPage` (loads and mounts the open app); `createRegionHost`; `shellVersion`; the router, the notices store, the app bars and the app ports (`createPorts`) |
| `@agentage/shell-core/test-support` | `fakeHost` and the lab apps, for the tests of a shell                                                                                                                                                                       |

## Rules

- The core never imports a shell package.
- A shell lists the core as a devDependency (`"@agentage/shell-core": "*"`): it is in the bundle,
  never in the install.
- A shell build scans the core source for Tailwind classes and `@agentage/components` imports
  (`scripts/build.mjs` of the shell).
