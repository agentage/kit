import {
  type ApiContext,
  createTestContext,
  ok,
  startTestServer,
  type PartContext,
  type Store,
  type TestVerb,
} from '@agentage/extension';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { create } from './index.js';

const ctx = createTestContext();
const { store } = ctx.extension;
let server: Awaited<ReturnType<typeof startTestServer>>;
// The store boots (WASM, migrations, seed) on first use: here, not inside a test's 5 s.
beforeAll(async () => {
  if (store) await ctx.store.query('select 1');
  server = await startTestServer({ create, ctx });
}, 30_000);
afterAll(async () => {
  await server.close();
  await ctx.close();
});

const json = { 'content-type': 'application/json' };
const post = (text: unknown) => ({ method: 'POST', headers: json, body: JSON.stringify({ text }) });
const NOTE = { id: expect.any(Number), createdAt: expect.any(String) };

type Who = { scopes: TestVerb[] } | { caller: null };
// One request on a server of its own: no store (notes in memory) unless ctx brings one.
const once = async (path: string, init?: RequestInit, given?: PartContext, who?: Who) => {
  const ctx = given ?? createTestContext({ store: false });
  const one = await startTestServer({ create, ctx, ...who });
  const res = await one.fetch(`/api/template${path}`, init);
  await one.close();
  return { status: res.status, body: (await res.json()) as unknown };
};

describe('GET /api/template/ping', () => {
  it.runIf(store)('counts the seeded note: the migration and the seed ran', async () => {
    const res = await server.fetch('/api/template/ping');
    expect(await res.json()).toEqual(ok({ msg: 'pong', notes: 1 }));
  });

  it('counts the rows of notes when the manifest keeps the store', async () => {
    const counted = { query: async () => ({ rows: [{ n: 3 }] }) } as Store;
    const ctx = createTestContext({ extension: { store: 'postgres' } });
    const { body } = await once('/ping', undefined, { ...ctx, store: counted });
    expect(body).toEqual(ok({ msg: 'pong', notes: 3 }));
  });

  it('answers notes null without a store', async () => {
    expect((await once('/ping')).body).toEqual(ok({ msg: 'pong', notes: null }));
  });
});

describe('POST and GET /api/template/notes', () => {
  it.runIf(store)('adds a note to the store and lists it first', async () => {
    const added = await server.fetch('/api/template/notes', post('saved'));
    expect([added.status, await added.json()]).toEqual([200, ok({ ...NOTE, text: 'saved' })]);
    const listed = await server.fetch('/api/template/notes?limit=1');
    expect(await listed.json()).toEqual(ok([{ ...NOTE, text: 'saved' }]));
  });

  it('reads and writes the store through SQL when the manifest keeps it', async () => {
    const sql: string[] = [];
    const row = { id: 7, text: 'hi', created_at: new Date(0) };
    const query = async (text: string) => (sql.push(text), { rows: [row] });
    const ctx = { ...createTestContext({ extension: { store: 'postgres' } }), store: { query } };
    const note = { id: 7, text: 'hi', createdAt: '1970-01-01T00:00:00.000Z' };
    expect((await once('/notes', post('hi'), ctx as PartContext)).body).toEqual(ok(note));
    expect((await once('/notes', undefined, ctx as PartContext)).body).toEqual(ok([note]));
    expect(sql.map((text) => text.split(' ')[0])).toEqual(['insert', 'select']);
  });

  it('trims the text and answers the note', async () => {
    const { status, body } = await once('/notes', post('  hi  '));
    expect([status, body]).toEqual([200, ok({ ...NOTE, id: 1, text: 'hi' })]);
  });

  it.each([
    ['empty', post('')],
    ['only spaces', post('   ')],
    ['over 500 characters', post('x'.repeat(501))],
    ['not a string', post(5)],
  ])('refuses a text %s with 400', async (_name, init) => {
    expect((await once('/notes', init)).status).toBe(400);
  });

  it('refuses a limit over 100 with 400', async () => {
    expect((await once('/notes?limit=101')).status).toBe(400);
  });

  it('checks the token scope: write adds, read is 403, anonymous is 401', async () => {
    const add = (who: Who, text: unknown = 'hi') => once('/notes', post(text), undefined, who);
    expect((await add({ scopes: ['write'] })).status).toBe(200);
    expect((await add({ scopes: ['write'] }, '')).status).toBe(400);
    expect((await add({ scopes: ['read'] })).status).toBe(403);
    expect((await add({ caller: null })).status).toBe(401);
    expect((await once('/notes', undefined, undefined, { scopes: ['read'] })).status).toBe(200);
  });
});

describe('the notes of each caller, in memory without a store', () => {
  const handlers: Record<string, (req: unknown) => unknown> = {};
  const route = ((method: string, path: string, _o: unknown, h: (req: unknown) => unknown) => {
    handlers[`${method} ${path}`] = h;
  }) as unknown as ApiContext['route'];
  const call = (key: string, sub: string | null, input: object) =>
    handlers[key]?.({ input, caller: sub && { sub, scopes: [] } });

  it('lists only the caller own notes, newest first; no caller is local', async () => {
    create({ ...createTestContext({ store: false }), route } as ApiContext);
    await call('post /notes', 'usr_a', { text: 'a1' });
    await call('post /notes', 'usr_a', { text: 'a2' });
    await call('post /notes', null, { text: 'mine' });
    const texts = async (sub: string | null, limit = 20) =>
      ((await call('get /notes', sub, { limit })) as { text: string }[]).map((n) => n.text);
    expect(await texts('usr_a')).toEqual(['a2', 'a1']);
    expect(await texts('usr_a', 1)).toEqual(['a2']);
    expect(await texts('usr_b')).toEqual([]);
    expect(await texts(null)).toEqual(['mine']);
  });
});
