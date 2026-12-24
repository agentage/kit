# @agentage/shell-core

This workspace (`packages/shell-core`, private) is the source that each shell package shares. It is
never published: a shell build (esbuild) bundles it into the shell page, as it bundles the shell's
own `src/`. The exports point to the TypeScript source, so there is no build step.

A shell is a built page that an app host serves at `/` (`@agentage/shell-dashboard` or `@agentage/shell-docs`). The
shell gives the frame; the core gives the parts that do not depend on a frame.

## The parts

| Import                              | What                                                                                                                                                                                                                        |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@agentage/shell-core`              | the host contract types, `useHostFeeds`, sign-in and sign-out; `AppPage` (loads and mounts the open app); `createRegionHost`; `shellVersion`; the router, the notices store, the app bars and the app ports (`createPorts`) |
| `@agentage/shell-core/test-support` | `fakeHost` and the lab apps, for the tests of a shell                                                                                                                                                                       |

## The primary extension of a host

A host with a shell names one primary extension. That extension overrides the default place of an
app: its pages are at `/` and `/<page>`, and its api part answers the files at `/`. A host with no
primary behaves as before. The core reads it from the `primary` field of the host document:
`viewOf(useRoute(), host)` turns a raw route into the route of the host, so a path of no other
row is a page of the primary row, `/` included; `pageHref(id, page, host)` builds the href of a
page, bare on the primary row where the host serves it bare; `createPorts(notices, bars, host)`
takes the host and its app navigates through that href (`navigate('guide')` goes to `/guide`,
`navigate('')` to `/`). A first segment the host keeps (`KEPT_FIRST_SEGMENTS`: `api`, `shell`,
`files` and its other own names) and the id of a row are never bare, and the row paths of today
keep their form.

## Rules

- The core never imports a shell package.
- A shell lists the core as a devDependency (`"@agentage/shell-core": "*"`): it is in the bundle,
  never in the install.
- A shell build scans the core source for Tailwind classes and `@agentage/components` imports
  (`scripts/build.mjs` of the shell).
