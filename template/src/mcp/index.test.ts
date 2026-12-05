import { createTestContext, type McpContext, startTestMcp } from '@agentage/extension';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { create } from './index.js';

type Handler = (args: object, caller: { sub: string; scopes: string[] } | null) => unknown;
const ctx = createTestContext();
let server: Awaited<ReturnType<typeof startTestMcp>>;
// The store boots (WASM, migrations, seed) on first use: here, not inside a test's 5 s.
beforeAll(async () => {
  if (ctx.extension.store) await ctx.store.query('select 1');
  server = await startTestMcp({ create, ctx });
}, 30_000);
afterAll(async () => {
  await server.close();
  await ctx.close();
});

describe('template notes tools', () => {
  it('declares list_notes with scope read and add_note with scope write', () => {
    const probe = createTestContext({ store: false });
    create(probe);
    expect(probe.tools.map(({ name, spec }) => [name, spec.scope])).toEqual([
      ['list_notes', 'read'],
      ['add_note', 'write'],
    ]);
  });

  it('adds a trimmed note and lists it first', async () => {
    const added = (await server.call('add_note', { text: '  hi  ' })) as { text: string };
    expect(added).toMatchObject({ text: 'hi' });
    const { notes } = (await server.call('list_notes', { limit: 1 })) as { notes: unknown[] };
    expect(notes).toEqual([added]);
  });
});

describe('the notes of each caller, in memory without a store', () => {
  const handlers: Record<string, Handler> = {};
  const tool = ((name: string, _spec: unknown, handler: Handler) => {
    handlers[name] = handler;
  }) as unknown as McpContext['tool'];
  const texts = async (sub: string | null) => {
    const caller = sub === null ? null : { sub, scopes: [] };
    const { notes } = (await handlers.list_notes?.({ limit: 20 }, caller)) as {
      notes: { text: string }[];
    };
    return notes.map((note) => note.text);
  };

  it('lists only the caller own notes, newest first; no caller is local', async () => {
    create({ ...createTestContext({ store: false }), tool } as McpContext);
    await handlers.add_note?.({ text: 'a1' }, { sub: 'usr_a', scopes: [] });
    await handlers.add_note?.({ text: 'a2' }, { sub: 'usr_a', scopes: [] });
    await handlers.add_note?.({ text: 'mine' }, null);
    expect(await texts('usr_a')).toEqual(['a2', 'a1']);
    expect(await texts('usr_b')).toEqual([]);
    expect(await texts(null)).toEqual(['mine']);
  });

  it('reads and writes the store through SQL when the manifest keeps it', async () => {
    const sql: string[] = [];
    const row = { id: 7, text: 'hi', created_at: new Date(0) };
    const store = { query: async (text: string) => (sql.push(text), { rows: [row] }) };
    const kept = createTestContext({ extension: { store: 'postgres' } });
    create({ ...kept, tool, store } as McpContext);
    await handlers.add_note?.({ text: 'hi' }, null);
    expect(await texts(null)).toEqual(['hi']);
    expect(sql.map((text) => text.split(' ')[0])).toEqual(['insert', 'select']);
  });
});
