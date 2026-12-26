# CLAUDE.md - agentage/kit

Public repo. The extension kit and its build tool, and the widget kit; no product code. Standards: the
engineering standards batch (repo-baseline, typescript, monorepo, code-style, testing, ci-cd,
docker-deploy, security, backend); this file only adds what the tree does not say. Words: [README.md](README.md)
"What is in this repo" (record, sealing: `docs/tool.md`); this file does not repeat the docs listed below.

## Where facts live

- `create(ctx)`, part kinds, pages map and redirects: `docs/parts.md` "Write the parts" (proof: `src/pages/`, `src/manifest/`).
- Manifest keys, their limits and defaults, the args of `commands`: `docs/manifest.md` (generated, proof: `src/manifest/*.schema.ts`).
- Members of `ctx` by part, `SharedError` codes: `docs/ctx.md` (a test compares it with the types: `src/context/ctx-reference.test.ts`).
- Migrations, seeds, store timeouts: `docs/parts.md` "Store" (proof: `src/store/migrations.ts`, `src/store/store.ts`).
- Job runs, command output, exit codes: `docs/parts.md` "Workers and commands" (proof: `src/worker/`, `src/command/`).
- Work folder of the worker (`ctx.work`, `workPath`, `AGENTAGE_WORK_DIR`): `docs/parts.md` "Work folder" (proof: `src/work/`).
- Data folder of a package with a git database (`ctx.dataDir`, `AGENTAGE_DATA_DIR`): `docs/parts.md` "Data folder" (proof: `src/context/data-dir.ts`).
- Spans, log rows, agcid, `ctx.exit`, `ctx.health`: `docs/parts.md` "Logs and spans".
- Test helpers: `docs/parts.md` "Tests" (proof: `src/context/test-context.ts`, `src/testing/`).
- Build steps, seven rules, image recipe, `up`, `down`, `token`, timeouts: `docs/tool.md` (proof: `src/tool/`).
- Part image entry, port, `AGENTAGE_*` settings: `docs/part-image.md` (proof: `src/runtime/`, `src/auth/part-auth.ts`).
- Host, daemon routes, limits, seal: `docs/part-image.md` "Host one extension" and `docs/daemon.md` (proof: `src/host/`, `packages/apphost/src/`).
- Keys of the cloud `installation.json` and the rules across them: `docs/installation.md` (generated, proof: `packages/apphost/src/cloud-installation.ts`, `cloud-rules.ts`).
- The packages and who calls whom: `docs/architecture.md`.
- All `AGENTAGE_*` names: `docs/environment.md` (names generated; the meaning of a new one goes in `scripts/env-meanings.mjs`).
- App host program: the router, request lines, security headers: `docs/apphost.md`.
- Manifest, record, discovery, `/health` and envelope schemas: `packages/extension/schemas/*.json` (generated, never edit by hand).
- Kit subpaths, the core client, check report JSON, secrets: `docs/extension-package.md`.
- Event line kinds, redaction and limits, events client: `packages/logs/README.md` (proof: `packages/logs/src/`).
- Widget: `docs/widget.md` "Imports", "Bundle output", "The harness page", "Rules the code enforces".
- App kit `@agentage/extension/app` (hooks, `Region`, `Popup`, `PanelTab`, test host): `packages/app/README.md`.
- Dashboard shell (`@agentage/shell-dashboard`, served by `@agentage/apphost`): `docs/shell-dashboard.md`.
- Docs shell (`@agentage/shell-docs`, same package shape; frame code only, the host, loader and router come from `packages/shell-core`): `packages/shell-docs/README.md`.
- Sign in, page token, `mintToken`, `revokeToken`, sign out: `docs/identity.md`.
- Data service of one app host: routes, limits, settings in `docs/data-service.md`; operator commands in `docs/data-operator.md`, `split-git` in `docs/data-split-git.md` (proof: `packages/data/src/`).
- The extension template: `template/` (its own `CLAUDE.md`, lockfile and CI files). It is not a workspace: it takes the kit
  from npm, and the root lint, format, tests, type-check, build and image context leave it out. The `Template` check
  runs its verify (which ends with `extension check`), `up --docker`, the e2e gate and `Template create` (short and long id) when
  `template/` or `ci.yml` changes. Its `README.md` is copied into each new extension with `template` replaced by the
  id: keep the id out of tables (prettier aligns them). The cli refuses a symbolic link in it.
- CI jobs: `.github/workflows/ci.yml`. Coverage floor: `vitest.config.ts`. Release rules: `docs/release.md` (proof: `.github/workflows/release.yml`).

Read the file named here before you read `src/` (`src/` = `packages/extension/src`).

## Commands

| Task    | Command                                                                                               |
| ------- | ----------------------------------------------------------------------------------------------------- |
| verify  | `npm run verify`: type-check, lint, lint:docs, format:check (Markdown too), test with coverage, build |
| test    | `npm test`, or one package: `npx vitest run packages/<p>`                                             |
| e2e     | `npm run test:e2e` (widget), `npm run test:e2e -w @agentage/shell-dashboard` (shell)                  |
| release | `prepare-release.yml` opens the PR; `auto-tag-on-merge.yml` tags it; `release.yml` publishes          |

- `npm run build && npm run schemas` - regenerate `packages/{extension,apphost}/schemas/*.json` from Zod; a
  test fails when the committed files drift
- `npm run docs` - regenerate the tables between the `generated` markers in `docs/` from those schemas
  (`scripts/docs-tables.mjs`); a test fails when a page drifts. Run it after `npm run schemas`.
- `npm run lint:docs` (`scripts/docs-lint.mjs`) fails on a relative link to no file or heading, on a line over
  400 characters in `docs/` and `README.md` (not a table, not code), and on a plan id in any Markdown page.
  A true exception is an entry in `docs-lint.json`: `{ "file", "rule", "text", "reason" }`.
- The tool: `node packages/extension/dist/tool/cli.js build|app|up|down|token`; details `docs/tool.md`.
- One package's type-check: `npx tsc -p packages/<p>/tsconfig.eslint.json --noEmit`
- A version bump touches the package's `package.json`; widget also `src/host/version.ts`; extension
  also the kit range `^<major.minor>` in `fixtures/*/package.json`, `src/test-support/packages.ts`
  and `src/tool/check.test.ts`
- Bump a package's version only when that package's files changed (`scripts/check-bumps.mjs` gates PRs)
- A new package: `tsconfig.json`, `tsconfig.eslint.json`, a root `tsconfig.json` reference, a
  `type-check` line, a CI pack-smoke step, then the lock (`npx npm@10 install`)
- Lockfile edits go through `npx npm@10 install`; keep only the lines you mean to change

## Commits

- Scopes: `extension, apphost, data, logs, widget, identity, shell, app, template, release, ci, docs, deps`; repo-level `ci`, `docs`, `chore`
  and `build` commits may go scopeless. Titles are conventional commits, 72 characters at most; CI
  checks the PR title. Titles of the dependency bot are exempt from the length rule.
- A release bump commit touches one package, or uses the `release` scope.

## Layout (`packages/extension/src`)

- `envelope/` ok, fail, parse, the closed error codes; `agcid/` UUIDv7, the request scope
  (`current.ts` has no express import, so logs and the tool stay loadable by the cli)
- `manifest/` the Zod manifest (`package.json` `agentage` key), parts normalization, reader,
  `entry.ts` (`loadCreate`: the one way part, command and build code reach a part's `create`)
- `agents/` the agent file `src/agents/<name>.agent.md`: schema, front matter parser, hash;
  `package-agents.ts` reads the agents of a package folder (rule: `tool/rules/agents.ts`); the
  runner library, its three ports in `runner.types.ts`; exported as `@agentage/extension/agents`
  (no express import); `agent-routes.ts` (internal) the run paths, seam in `agent-routes.types.ts`;
  `agent-runs.ts` (internal) the start of a run, seam in `agent-runs.types.ts`;
  `agent-service.ts` (internal) both for `ctx.agents.serve` on a cloud host;
  `agent-forward.ts` (internal) the same paths, handed to the own worker;
  `remote-tools.ts` (internal) the tools of a run over the MCP endpoint of another process
- `discovery/` the build record, the served discovery document, the committed `openapi.json`
- `context/` ctx, settings from `AGENTAGE_SETTINGS`, `createTestContext` (parts and commands)
- `server/` the kit app every part runs (`createPartApp`), errors, listen and shutdown
- `runtime/` the image entry `dist/runtime/main.js <part>` and `RUNNERS`, one per part kind
- `api/` `ctx.route` registry and the OpenAPI generator (no express import: the tool reads it);
  `server/api-routes.ts` mounts the routes
- `mcp/` tool registry, SDK v2 server factory, the `/mcp` app, the two-era snapshot client;
  `gateway-handler.ts` (internal) serves one merged endpoint over a list and a call callback
- `mcp-client/` the client of the MCP endpoint of a part, `targetOf` the transport of an address; exported
  through `internal/`
- `worker/` cron, scheduler (no overlap, run log capture), `agentage_job_runs`
- `work/` the work folder path helper (`workPath`, `ctx.work`): segment rule, link check
- `store/` the pg pool, migrations and seeds, the migrate entry `dist/store/migrate.js`, the
  in-process test store (PGlite, an optional peer)
- `pages/`, `ui/` the static page helper and the ui file server; `command/` the cli part runner
- `tool/` build, `check.ts` and `rules/` (the seven conformance rules; `fixtures/` holds one
  base package and one overlay per rule, `npm run check:fixtures`), the per-part stage and recipe,
  the record extras, `up/` (compose, gateway,
  dev issuer, wait, down, token); exported as `@agentage/extension/tool`; it must not import the
  server stack (`tool-imports.test.ts` guards it, the cli loads it)
- `contracts/` the wire schemas clients read (envelopes, discovery, health, agcid); exported as
  `@agentage/extension/contracts`; it imports zod only (`contracts-imports.test.ts` guards it)
- `index.test.ts` pins the three public surfaces (sealing): main keeps the author surface
- `host/` `hostExtension` (one package's api, mcp and worker on one app: `/api/{id}/*`, `/mcp/{id}`, no token, PGlite in a data
  folder), `main.ts` (the daemon child and the one container entry `dist/host/main.js`);
  exported as `@agentage/extension/host`. `internal/` the kit modules `@agentage/apphost` builds
  on (`@agentage/extension/internal`, not a public api)
- `packages/apphost` `@agentage/apphost`, the app host program: `createDaemon`, the daemon
  routes, the runner, one child per extension, `installation.json`; it imports the kit, never the reverse
- `core-client/` `createCoreClient`, the one client of the core (market reads, logs send); it
  never throws, one deadline per call; exported as `@agentage/extension/core`
- `schemas/` JSON Schema generation; `test-support/` fixtures, excluded from the build

## Layout (`packages/widget`)

- `src/host/` the bridge: `useHost`, `tool` (2026-07-28 `tools/call` over `POST /mcp`), `api`
- `src/ds/` `Button`, `Card` and the sheet: `widget.css` compiled by `scripts/build-css.mjs` into
  the gitignored `styles.generated.ts` (`npm run css`, run by type-check, test and build);
  `@property` goes to the document, the rest is adopted per shadow root
- `src/register/` `registerWidgets`, the element (`defineWidget`, internal), the error box
- `src/bundle/` the bundler and the `agentage-widget` bin; `src/harness/` the harness page logic
  (bundled to `dist/ui/harness.js`; the template is `harness/harness.html`)
- `e2e/` Playwright: bundles the fixture, serves it under the ui CSP with a stub `/mcp`, an axe
  WCAG A/AA sweep (it reaches into the shadow root) and screenshots in light and dark;
  `src/test-support/fixture` is the probe's echo widget; widget `.tsx` lints with
  jsx-a11y and react-hooks (`overrides` lets jsx-a11y run on ESLint 10)

## Layout (`packages/logs`)

- `event.schema.ts` the line (`EventSchema`, seven kinds), `rows.ts` one row per unit
  of work with its level rule, `logger.ts` (`loggerOf` over one `row` sink, `createLogger` to
  stderr), `redact.ts`, `parse-line.ts` (a non-event line is a raw `log` row), `events-client.ts`
  (batches under 1 MB, 5 s timeout, one retry), `uuidv7.ts` (the agcid, 32 hex). zod and node only:
  the kit and the cli load it, so no express. The kit feeds the request context
  (`agcid/current.ts`, `log/who.ts`).

## Layout (`packages/identity`)

- identity: `auth.schema.ts` (schemas, types), `auth.client.ts` (auth's REST, typed errors), `identity.ts` (`createIdentity`, the token
  cache), `index.ts`, `test-support/fake-auth.ts` (a fake auth built from `fixtures/auth-*.json`)

## Gotchas

- `template/` is not a workspace: run `npm ci` and `npm run verify` inside it. Its `.github/` files
  never run here; `agentage extension create` copies them once the cli takes `template/`. The
  `Template` job runs its CI.
- Screenshot baselines are made in `mcr.microsoft.com/playwright:v1.65.1-noble` (the CI job's
  image), never on a host: `npx playwright test -c packages/widget --update-snapshots` inside it.
- Browser code uses `zod/mini` with `import * as z`: full `zod` or a named import puts about
  400 KB into every widget bundle.
- The bundler resolves `@agentage/widget/*` to its own copy, so one bundle has one runtime.
- `express` is an optional peer: extensions declare it, the cli (tool only) does not get it.
- The record is mounted into the container at deploy time: an image cannot carry its own digest.
- `/health` checks the socket's local address, so a published Docker port answers 404 by design;
  use `--network host` or `docker exec` to read it.
- `ctx.store` is always present; without a store part it throws on first use.
- The pages part is a kit-served static map; the kit serves no Next.js pages.
- Tokens are on in every api and mcp part (`auth/part-auth.ts`). Without `AGENTAGE_ISSUER`, or
  with a host off `AGENTAGE_AUDIENCE`, the part does not start. Each route asks
  for its OpenAPI operation's access, each `tools/call` for its tool's `scope` (read when
  undeclared). The test servers (`startTestServer`, `startTestMcp`) run without a check and
  `createTestContext` gives a fixed caller. `tokenIdOf(caller)` reads the jti of a verified bearer caller (tools and routes; `undefined` for none). Under `up` the tokens name the issuer
  `http://issuer:3000` (the parts reach it there) while the host mints at `localhost:4281`.
- `up` names its compose project per working copy; scripts reach it with
  `-f .agentage/compose.json`, never `-p`. The ui CSP allows the dev issuer only when
  `AGENTAGE_DEV_ISSUER` is set (only `up` sets it).
- CI's image smoke clones agentage/examples master (or, on a PR, the branch of the same name
  when one exists), takes extensions/probe (the repo root when absent), installs the packed packages it uses and runs `up`: a probe change can turn
  this CI red, and a kit change that breaks the probe never reaches npm.
- Public repo: no secrets, no internal hosts, no provider names, no roadmap in code or docs.
- Docs: sentences of 25 words or fewer, no em dash, no plan ids a reader cannot open.
- UI in the shell, the app kit and `template/` is built from `@agentage/components`. Look in the
  catalog first: <https://components.agentage.io>. Fix a missing or wrong component with a
  pull request in `agentage/components`, not with a local copy. Do not use `@agentage/design-system`.
  The widget keeps its own `Button` and `Card` in `packages/widget/src/ds/`.
