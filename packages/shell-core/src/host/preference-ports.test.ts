import { describe, expect, it, vi } from 'vitest';
import { extensionSwitchesOf, preferencesPortOf } from './preference-ports.js';
import { createPreferences } from './preferences.js';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const item = (extensionId: string, data: object, etag: string) => ({
  extensionId,
  data,
  etag,
  updatedAt: '2026-12-13T10:00:00.000Z',
});

// A host that lists the shell and memory documents, then echoes each PUT as saved.
const storeOf = async () => {
  const puts: { url: string; body: { data: object } }[] = [];
  const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
    if (!init?.method) {
      const shell = item('shell', { enabled: { memory: false }, theme: 'dark' }, '"e1"');
      return json({ success: true, data: [shell, item('memory', { v: 1 }, '"m1"')] });
    }
    const body = JSON.parse(String(init.body)) as { data: object };
    puts.push({ url, body });
    return json({ success: true, data: item(url.split('/').at(-1)!, body.data, '"x"') });
  }) as unknown as typeof fetch;
  const store = createPreferences(fetchImpl);
  await store.load();
  return { store, puts };
};

describe('the app ports over the shell store', () => {
  it('an app port reads and writes only its own id', async () => {
    const { store, puts } = await storeOf();
    const port = preferencesPortOf(store, 'memory');
    expect(port.document()).toEqual({ v: 1 });
    expect(port.ready()).toBe(true);
    await port.save((doc) => ({ ...doc, v: 2 }));
    expect(puts.map((p) => p.url)).toEqual(['/api/platform/preferences/memory']);
  });

  it('the switches set, clear and keep the other keys of the shell document', async () => {
    const { store, puts } = await storeOf();
    const switches = extensionSwitchesOf(store);
    expect(switches.get('memory')).toBe(false);
    expect(switches.get('notes')).toBeNull();
    await switches.set('notes', false);
    expect(puts[0]?.body.data).toEqual({ enabled: { memory: false, notes: false }, theme: 'dark' });
    await switches.set('memory', null);
    expect(puts[1]?.body.data).toEqual({ enabled: { notes: false }, theme: 'dark' });
    expect(switches.get('memory')).toBeNull();
  });

  it('not ready before the read: a switch writes nothing', async () => {
    const store = createPreferences(vi.fn() as unknown as typeof fetch, 'unavailable');
    const switches = extensionSwitchesOf(store);
    expect(switches.ready()).toBe(false);
    await expect(switches.set('memory', false)).rejects.toThrow('not loaded');
  });
});
