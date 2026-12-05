# Build an extension

This page is enough to build one extension and get it green. The code examples are lines of the `template/` folder, which `create` copies: the word `template` in them is your id.

## 1. Create

```bash
npx @agentage/cli@latest extension create my-ext app api --no-install
cd extension-my-ext && npm ci
```

- Name the parts after the id, separated by spaces. Without parts, `create` keeps all eight. Keep at least one of `pages`, `ui`, `api` or `mcp`. The folder is `extension-<id>`.
- `--blank` keeps the parts in their smallest form, without the notes example: a public `/ping` route, one mcp tool `ping`, no migration of its own. Section 9 is then not needed.
- `--into <dir>` writes `<dir>/<id>` for a shared repo (for example `extensions/`), with no repo files of its own, and prints the edits for the repo root.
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
// src/lib/notes.schema.ts
export const NoteInput = z.object({ text: z.string().trim().min(1).max(500) });
export const NoteQuery = z.object({ limit: z.coerce.number().int().min(1).max(100).default(20) });
// src/api/index.ts, inside create({ route, store, extension })
const list = { summary: 'List my notes, newest first', input: NoteQuery, output: z.array(Note) };
route('get', '/notes', list, (req) => notes.list(req.caller?.sub ?? 'local', req.input.limit));
const add = { summary: 'Add a note', scope: 'write', input: NoteInput, output: Note } as const;
route('post', '/notes', add, (req) => notes.add(req.caller?.sub ?? 'local', req.input.text));
```

## 4. The app part

`src/app/index.tsx` default-exports one React component. Call the own api with `useAppHost().api<T>(path, init?: RequestInit)` from `@agentage/extension/app`. The path is under `/api/<id>`. It returns the envelope `data`, or throws an error with `code` and `status`. Raw `fetch` in `src/app` is a lint error. `useAppHost().fetch(path, init?)` calls the same api and returns the `Response`, for a body that is not the envelope. Send a JSON body with its content type (a `GET` needs no `init`):

```tsx
const { api } = useAppHost();
const list = await api<Note[]>(`/notes?limit=${limit}`);
const init = { method: 'POST', headers: { 'content-type': 'application/json' } };
const note = await api<Note>('/notes', { ...init, body: JSON.stringify({ text }) });
```

`src/app/index.tsx` is the whole screen: a list with an empty state and a load-failure `Alert`, a `FormField` with an `Input`, a `Select` for the limit and an Add `Button` with `pending` (the width does not change). The api validates the text: the screen shows the message of the error and does not repeat the rule.

Build the UI only from `@agentage/components`, by subpath (`@agentage/components/button`); `check` accepts `^0.21` to `^0.24`. Find components in the catalog <https://components.next.agentage.io>. The props are in `node_modules/@agentage/components/dist/components/<name>.d.ts`.

## 5. Share types

A part imports only its own folder and `src/lib/`. Put the code that parts share in `src/lib/`, with its test beside it: the template keeps the notes schemas and the seam there (`src/lib/notes.schema.ts`, `src/lib/notes.ts`). `create` removes a `src/lib` file that no kept part imports. A type-only import (`import type`) from another part is allowed. A value import is refused by the `sealing` rule and by `src/manifest.test.ts`.

## 6. Tests

Tests sit beside the code in `src/<part>/`. The floor in `vitest.config.ts` is 70% for each of statements, branches, functions and lines. Branches fail first: every `?.`, `??`, `||` and `if` adds a branch that a test must reach. Stay above the floor the cheap way:

- Do not write an optional chain or a fallback that no test reaches.
- Return early while data loads, instead of a guard on each use.
- Test one failure path of each handler and of the screen.

- `startTestServer({ create })` runs the api part in the real kit app with no token check. The caller is `usr_test` with the one scope `<id>:read`; the id comes from `package.json`.
- Pass `scopes` to run the real token check: the caller is `usr_test` with `<id>:<verb>` for each verb (`read`, `write`, `admin`). A missing scope is 403. `caller: null` is anonymous: on a route with `read`, `write` or `admin` scope it answers 401 `UNAUTHORIZED`. `caller` and `scopes` together throw. To test the anonymous fallback (`req.caller?.sub ?? 'local'`), use a route with scope `public` or `optional`.
- A caller binds to one server: to test another caller, start another server.
- Each `startTestServer` call runs `create` again, so tests share no state. Call `close()` after. `startTestMcp({ create })` does the same for the mcp part.
- The app part: render it in `TestHost` with a `reply` function; `createTestRecord()` records the calls. Both come from `@agentage/extension/app/test-host`, with the type `TestCall` for the `reply` argument. A recorded call has `id`, `path`, `method`, `headers` and `body`. The `body` is already parsed JSON. See `src/app-part.test.tsx`.
- A `Select` of `@agentage/components` renders a `button[role="combobox"]`. Click it, then click the `[role="option"]` with your label. The options render in jsdom, so this is stable.

```ts
const json = { 'content-type': 'application/json' };
const post = (text: unknown) => ({ method: 'POST', headers: json, body: JSON.stringify({ text }) });
const server = await startTestServer({ create, ctx: createTestContext({ store: false }) });
const res = await server.fetch('/api/template/notes', post('  hi  '));
expect(await res.json()).toEqual(ok({ id: 1, text: 'hi', createdAt: expect.any(String) }));
await server.close();
// The token check, one server per caller (src/api/index.test.ts): POST /notes has scope write.
const add = async (who: { scopes: TestVerb[] } | { caller: null }, text: unknown = 'hi') => {
  const one = await startTestServer({ create, ctx: createTestContext({ store: false }), ...who });
  const { status } = await one.fetch('/api/template/notes', post(text));
  await one.close();
  return status;
};
expect(await add({ scopes: ['write'] })).toBe(200);
expect(await add({ scopes: ['write'] }, '')).toBe(400);
expect(await add({ scopes: ['read'] })).toBe(403);
expect(await add({ caller: null })).toBe(401);
```

An app test, in a `// @vitest-environment jsdom` file with `IS_REACT_ACT_ENVIRONMENT` set as in `src/app-part.test.tsx`, which has the helpers `mount`, `click`, `button` and `type` (the last sets an input value):

```tsx
const reply = (call: TestCall) => (call.method === 'POST' ? { id: 2, text: 'new' } : []);
const { record, el } = await mount(reply);
await type(el, 'new');
await click(button(el, 'Add'));
expect(record.calls[1]).toMatchObject({ method: 'POST', path: '/notes', body: { text: 'new' } });
await click(el.querySelector('button[role="combobox"]') ?? undefined);
const options = [...document.querySelectorAll('[role="option"]')];
await click(options.find((o) => o.textContent?.includes('Show 5')));
expect(record.calls[2]?.path).toBe('/notes?limit=5');
```

To test a refused call, make `reply` throw an `Error`: the screen shows its message.

## 7. The loop

1. `npm run verify`: type-check, lint, format check, tests with coverage, build, then `npm run check` (`agentage extension check`, the cli version that `package.json` pins).
2. After any route or tool change: `npm run build && npx agentage extension check --write`. `check --write` writes the contract files in the prettier format of the extension (cli 0.81 or newer), so `npm run format` is not needed after it. Until the routes and the contract agree, `check` and so `verify` are red: run this command once after your first route change.
3. `check` must print `PASS <id> <version> conforms (6 rules)`. It reads `dist/`: build first. On FAIL, it names the rule:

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

## 9. Replace the example

Each part shows the same feature, notes (`create --blank` starts without it). Rename or delete, part by part:

- lib: `src/lib/notes.ts` (`notesOf`, the data-access seam of the api and mcp parts) and `src/lib/notes.schema.ts`.
- api, mcp: the routes in `src/api/index.ts` and the tools in `src/mcp/index.ts`. Keep `/ping`: the gate calls it without a token.
- store: `migrations/001-notes.sql` and `seeds/001-note.sql`. Never edit a migration that ran: add a new one.
- app, ui, worker: `src/app/index.tsx`, `src/ui/notes-tile.tsx` and the job `count-notes`. Tests sit beside each, and `src/app-part.test.tsx`.
- `docs/parts.md` describes the example. `openapi.json` and `<id>.mcpc.json` are generated: run `npm run build && npx agentage extension check --write`, then `npm run verify`.

## 10. Done

- [ ] `npm run verify` is green, coverage at 70% or more, and it prints the `check` PASS line.
- [ ] The example is renamed or replaced; `README.md` names only the parts you kept.
- [ ] Each part you kept has its tests beside it in `src/<part>/`.
- [ ] Under `up`, the page and each route answer as their tests say.

## Deploy

A release deploys nothing. An operator lists the extension on an app host. The rows for that are in the `CLAUDE.md` of the created extension, section "The deployment row". Do not repeat them.
