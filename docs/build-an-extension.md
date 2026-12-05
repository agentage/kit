# Build an extension

This page is enough to build one extension and get it green. The examples use the id `my-ext`.

## 1. Create

```bash
npx @agentage/cli@latest extension create my-ext app api --no-install
cd extension-my-ext && npm ci
```

- Name the parts after the id, separated by spaces. Without parts, `create` keeps all eight. Keep at least one of `pages`, `ui`, `api` or `mcp`. The folder is `extension-<id>`.
- `--no-install` only copies the folder: no `npm ci`, no build, no daemon. Use it in automation. In the folder, run `npx agentage`: it runs the cli that `package.json` pins.
- The id has lowercase letters, digits and `-`, and starts with a letter. `create` refuses a part name (`app`, `api`, `ui`, `mcp`). `check` refuses other reserved ids (`extension`, `auth`, `shell`) and ids over 32 characters.

## 2. Pick the parts

| Part     | Use it for                                                     |
| -------- | -------------------------------------------------------------- |
| `pages`  | static pages served by the kit: a map of path to text or bytes |
| `app`    | a React page in the app shell, at `/<id>`                      |
| `ui`     | widgets (custom elements) built on `@agentage/widget`          |
| `api`    | HTTP routes under `/api/<id>/`                                 |
| `mcp`    | MCP tools, served as `<id>_<name>`                             |
| `worker` | jobs on a five-field cron                                      |
| `cli`    | terminal commands, one handler per command in the manifest     |
| `store`  | a postgres store: `migrations/` and `seeds/`, no `src/` folder |

## 3. The api part

`src/api/index.ts` exports only `create`. Declare each route with `route(method, path, { summary, scope?, input?, output? }, handler)`. The methods are `get`, `post`, `put`, `patch` and `delete`. A path segment `{name}` arrives in `req.params`.

- The handler returns plain data. The kit wraps it in the envelope `{ success: true, data }`.
- `input` is a Zod object, read from the query on `get` and `delete` (use `z.coerce` for numbers) and from the JSON body otherwise. It arrives validated as `req.input`; a bad input is a 400.
- `scope` is `read` (the default), `write`, `admin`, `public` (no token) or `optional` (no token or a read token). The token must carry `<id>:read`, `<id>:write` or `<id>:admin`.
- The caller is `req.caller` (`sub`, `scopes`). It is null on the local daemon with no signed-in user, and there on admin routes. Write `req.caller?.sub ?? 'local'`.
- To fail with a status, `throw fail(code, message)` from `@agentage/extension`, for example `VALIDATION_ERROR` 400, `FORBIDDEN` 403, `NOT_FOUND` 404, `CONFLICT` 409, `RATE_LIMITED` 429, `UNAVAILABLE` 503.

```ts
import { fail, type ApiContext } from '@agentage/extension';
import { Note, NoteInput } from '../lib/note.schema.js';
export function create({ route }: ApiContext) {
  const spec = { summary: 'Save a note', scope: 'write', input: NoteInput, output: Note } as const;
  route('put', '/notes/{key}', spec, (req) => {
    if (req.params.key === 'new') throw fail('CONFLICT', 'The key new is reserved');
    return { key: req.params.key, text: req.input.text, by: req.caller?.sub ?? 'local' };
  });
}
```

## 4. The app part

`src/app/index.tsx` default-exports one React component. Call the own api with `useAppHost().api<T>(path, init?: RequestInit)` from `@agentage/extension/app`. The path is under `/api/<id>`. It returns the envelope `data`, or throws an error with `code` and `status`. Raw `fetch` in `src/app` is a lint error. Send a JSON body with its content type:

```tsx
const { api } = useAppHost();
const note = await api<Note>('/notes/a', {
  method: 'PUT',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ text: 'hi' }),
});
```

Build the UI only from `@agentage/components`, by subpath (`@agentage/components/button`); `check` accepts `^0.21` to `^0.24`. Find components in the catalog <https://components.next.agentage.io>. The props are in `node_modules/@agentage/components/dist/components/<name>.d.ts`.

## 5. Share types

A part imports only its own folder and `src/lib/`. Put the Zod schemas that the api, mcp and app parts share in `src/lib/`, for example `src/lib/note.schema.ts`. A type-only import (`import type`) from another part is allowed. A value import is refused by the `sealing` rule and by `src/manifest.test.ts`.

## 6. Tests

Tests sit beside the code in `src/<part>/`. The floor in `vitest.config.ts` is 70% for each of statements, branches, functions and lines. Branches fail first: every `?.`, `??`, `||` and `if` adds a branch that a test must reach. Stay above the floor the cheap way:

- Do not write an optional chain or a fallback that no test reaches.
- Return early while data loads, instead of a guard on each use.
- Test one failure path of each handler and of the screen.

- `startTestServer({ create })` runs the api part in the real kit app with no token check. The caller is `usr_test` with the one scope `<id>:read`; the id comes from `package.json`.
- Pass `caller` to run the real check: a missing scope is 403. `caller: null` is anonymous: on a route with `read`, `write` or `admin` scope it answers 401 `UNAUTHORIZED`. To test the anonymous fallback (`req.caller?.sub ?? 'local'`), use a route with scope `public` or `optional`.
- Each `startTestServer` call runs `create` again, so tests share no state. Call `close()` after. `startTestMcp({ create })` does the same for the mcp part.
- The app part: render it in `TestHost` with a `reply` function; `createTestRecord()` records the calls. Both come from `@agentage/extension/app/test-host`, with the type `TestCall` for the `reply` argument. A recorded call has `id`, `path`, `method`, `headers` and `body`. The `body` is already parsed JSON. See `src/app-part.test.tsx`.
- A `Select` of `@agentage/components` renders a `button[role="combobox"]`. Click it, then click the `[role="option"]` with your label. The options render in jsdom, so this is stable.

```ts
const caller = { sub: 'usr_1', scopes: ['my-ext:write'] };
const server = await startTestServer({ create, caller });
const headers = { 'content-type': 'application/json' };
const init = { method: 'PUT', headers, body: '{"text":"hi"}' };
const res = await server.fetch('/api/my-ext/notes/a', init);
expect(await res.json()).toEqual(ok({ key: 'a', text: 'hi', by: 'usr_1' }));
await server.close();
```

An app test, in a `// @vitest-environment jsdom` file with `IS_REACT_ACT_ENVIRONMENT` set as in `src/app-part.test.tsx`:

```tsx
const record = createTestRecord();
const reply = (_call: TestCall) => ({});
const el = document.body.appendChild(document.createElement('div'));
await act(async () =>
  createRoot(el).render(
    <TestHost id="my-ext" record={record} reply={reply}>
      <App />
    </TestHost>
  )
);
const click = (node?: Element) => act(async () => (node as HTMLElement).click());
await click(el.querySelector('button[role="combobox"]') ?? undefined);
const options = [...document.querySelectorAll('[role="option"]')];
await click(options.find((o) => o.textContent?.includes('Beta')));
await click([...el.querySelectorAll('button')].find((b) => b.textContent === 'Save'));
expect(record.calls[0]).toMatchObject({ path: '/notes/a', method: 'PUT', body: { text: 'b' } });
```

## 7. The loop

1. `npm run verify`: type-check, lint, format check, tests with coverage, build.
2. After any route or tool change: `npm run build && npx agentage extension check --write && npm run format`. `check --write` writes the contract files in the prettier format of the extension, so `npm run format` is optional after it. Until the routes and the contract agree, `check` is red: run this command once after your first route change.
3. `npx agentage extension check` must print `PASS <id> <version> conforms (6 rules)`. It reads `dist/`: build first. On FAIL, it names the rule:

- `manifest`: the `agentage` block of `package.json` is valid. Fix the id or the block.
- `entries`: `dist/` exists, each part exports only `create`. Build; move other exports to `src/lib`.
- `surface`: `openapi.json` and `<id>.mcpc.json` equal the code. Run step 2.
- `stack`: express 5, zod 4, `@modelcontextprotocol/server` 2, the kit in `engines.agentage`. Fix the ranges.
- `store`: the migrations apply on postgres (skipped without Docker). Add a new migration; never edit one that ran.
- `sealing`: no `process`, no `listen()`, no absolute agentage URL, no import of another part. Read settings from `ctx`.

## 8. Run it

`npx agentage extension up` needs one git commit: `git init -b master && git add -A && git commit -m init`. It runs the folder on the local daemon and reloads each saved change in `src/`.

- The app page is `http://127.0.0.1:4243/<id>`. The api is `http://127.0.0.1:4243/api/<id>/...`.
- Ctrl-C stops the watch. The daemon keeps the extension until `npx agentage extension down`.

## 9. Remove the demo

The api and the store are an example feature, notes: keep them and change them to your own feature.

- store: `migrations/001-notes.sql` (the table `notes`) and `seeds/001-note.sql`. Rename the table and its columns.
- api: `src/api/notes.schema.ts` (the Zod schemas), `src/api/notes.ts` (`notesOf`, the one data-access seam: the store, or memory without the store part), the routes in `src/api/index.ts` and their tests. Keep `/ping`: it is the public route that the gate and the docs call without a token.
- app: `src/app/index.tsx` lists the notes; `src/app-part.test.tsx` tests it.

The other parts show the same notes feature. Keep them and change them, or replace them, in the parts you kept:

- mcp: `src/mcp/index.ts` (the tools `list_notes` and `add_note`), `src/mcp/notes.ts` (its own copy of the api seam) and the test. ui: `src/ui/notes-tile.tsx`, `index.ts`, `harness.spec.ts`.
- cli and worker: the command `notes` (also in `package.json`) and the job `count-notes`.
- The demo lines in `README.md` and `docs/run-locally.md`.

`openapi.json` and `<id>.mcpc.json` are generated by `check --write`. Never edit them by hand.

## 10. Done

- [ ] `npm run verify` is green, coverage at 70% or more.
- [ ] `npx agentage extension check` prints PASS, after the contracts were written again.
- [ ] No demo code or demo text is left; `README.md` names only the parts you kept.
- [ ] Each part you kept has its tests beside it in `src/<part>/`.
- [ ] Under `up`, the page and each route answer as their tests say.

## Deploy

A release deploys nothing. An operator lists the extension on an app host. The rows for that are in the `CLAUDE.md` of the created extension, section "The deployment row". Do not repeat them.
