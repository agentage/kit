import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPreferences, PreferencesError } from './preferences.js';

interface Sent {
  url: string;
  method: string;
  headers: Record<string, string>;
  body?: unknown;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const item = (extensionId: string, data: object, etag: string) => ({
  extensionId,
  data,
  etag,
  updatedAt: '2026-12-13T10:00:00.000Z',
});
const LIST = [
  item('shell', { enabled: { memory: false } }, '"e1"'),
  item('memory', { v: 1 }, '"m1"'),
];

// A fake host: each answer in turn; every request is kept.
type Answer = (url?: unknown, init?: RequestInit) => Response | Promise<Response>;
const hostOf = (...answers: Answer[]) => {
  const sent: Sent[] = [];
  const fetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined;
    const headers = Object.fromEntries(new Headers(init?.headers).entries());
    sent.push({ url: String(url), method: init?.method ?? 'GET', headers, body });
    const next = answers.shift();
    if (!next) throw new Error('no answer left');
    return next(url, init);
  }) as unknown as typeof fetch;
  return { sent, fetchImpl };
};
const listed = () => json({ success: true, data: LIST, meta: { pagination: { limit: 200 } } });

afterEach(() => vi.useRealTimers());

describe('the preferences read', () => {
  it('reads every document once; a second load joins the first', async () => {
    const host = hostOf(listed);
    const prefs = createPreferences(host.fetchImpl);
    await Promise.all([prefs.load(), prefs.load()]);
    await prefs.load();
    expect(host.sent.map((s) => s.url)).toEqual(['/api/platform/preferences?limit=200']);
    expect(host.sent[0]?.headers['x-agentage-app']).toBeUndefined();
    expect(prefs.current().status).toBe('ready');
    expect(prefs.document('shell')).toEqual({ enabled: { memory: false } });
    expect(prefs.document('none')).toEqual({});
  });

  it.each([
    ['404', () => json({ success: false, error: { code: 'NOT_FOUND' } }, 404)],
    ['401', () => json({ success: false, error: { code: 'UNAUTHORIZED' } }, 401)],
    ['503', () => json({ success: false, error: { code: 'UNAVAILABLE' } }, 503)],
    ['a body that is not JSON', () => new Response('<html>', { status: 200 })],
    ['data that is not a list', () => json({ success: true, data: { url: '/api/x' } })],
    ['a network error', () => Promise.reject(new TypeError('offline'))],
  ])('%s: unavailable, every document {}, no second read', async (_name, answer) => {
    const host = hostOf(answer);
    const prefs = createPreferences(host.fetchImpl);
    await prefs.load();
    await prefs.load();
    expect(prefs.current().status).toBe('unavailable');
    expect(prefs.document('shell')).toEqual({});
    expect(host.sent).toHaveLength(1);
  });

  it('a host that does not answer is unavailable after the time-out', async () => {
    vi.useFakeTimers();
    const hung = (_url: unknown, init?: RequestInit) =>
      new Promise<Response>((_ok, fail) =>
        init?.signal?.addEventListener('abort', () => fail(new Error('aborted')))
      );
    const prefs = createPreferences(hung as unknown as typeof fetch);
    const loaded = prefs.load();
    await vi.advanceTimersByTimeAsync(4_000);
    await loaded;
    expect(prefs.current().status).toBe('unavailable');
  });

  it('drops an item of the wrong shape, keeps the rest', async () => {
    const data = [...LIST, { extensionId: 'bad', data: [] }, { data: {} }];
    const prefs = createPreferences(hostOf(() => json({ success: true, data })).fetchImpl);
    await prefs.load();
    expect([...prefs.current().docs.keys()]).toEqual(['shell', 'memory']);
  });
});

describe('the preferences write', () => {
  const ready = async (...answers: Answer[]) => {
    const host = hostOf(listed, ...answers);
    const prefs = createPreferences(host.fetchImpl);
    await prefs.load();
    return { host, prefs };
  };

  it('refuses to write before the read succeeded, with no request', async () => {
    const host = hostOf(() => json({}, 404));
    const prefs = createPreferences(host.fetchImpl);
    await expect(prefs.save('memory', () => ({}))).rejects.toBeInstanceOf(PreferencesError);
    await prefs.load();
    await expect(prefs.save('memory', () => ({}))).rejects.toThrow('not loaded');
    expect(host.sent).toHaveLength(1);
  });

  it('replaces a known document with If-Match and keeps the answer', async () => {
    const saved = item('memory', { v: 2 }, '"m2"');
    const { host, prefs } = await ready(() => json({ success: true, data: saved }));
    const heard = vi.fn();
    prefs.subscribe(heard);
    const out = await prefs.save('memory', (doc) => ({ ...doc, v: 2 }));
    expect(out).toEqual({ v: 2 });
    expect(host.sent[1]).toMatchObject({
      url: '/api/platform/preferences/memory',
      method: 'PUT',
      headers: { 'if-match': '"m1"', 'content-type': 'application/json' },
      body: { data: { v: 2 } },
    });
    expect(prefs.document('memory')).toEqual({ v: 2 });
    expect(heard).toHaveBeenCalledOnce();
  });

  it('creates a new document with If-None-Match: *', async () => {
    const saved = item('notes', { a: 1 }, '"n1"');
    const { host, prefs } = await ready(() => json({ success: true, data: saved }, 201));
    await prefs.save('notes', () => ({ a: 1 }));
    expect(host.sent[1]?.headers['if-none-match']).toBe('*');
    expect(host.sent[1]?.headers['if-match']).toBeUndefined();
  });

  it('on 412 runs the update again on the stored document, then one more PUT', async () => {
    const now = item('shell', { enabled: { memory: false, notes: false } }, '"e2"');
    const changed = json(
      { success: false, error: { code: 'PRECONDITION_FAILED', details: { current: now } } },
      412
    );
    const saved = item('shell', { enabled: { memory: false, notes: false, todo: false } }, '"e3"');
    const { host, prefs } = await ready(
      () => changed,
      () => json({ success: true, data: saved })
    );
    const off = (doc: Record<string, unknown>) => ({
      enabled: { ...(doc['enabled'] as object), todo: false },
    });
    await prefs.save('shell', off);
    expect(host.sent[2]?.headers['if-match']).toBe('"e2"');
    expect(host.sent[2]?.body).toEqual({ data: saved.data });
    expect(prefs.document('shell')).toEqual(saved.data);
  });

  it('a 412 on a document deleted meanwhile replays as a create', async () => {
    const gone = json({ success: false, error: { details: { current: null, etag: null } } }, 412);
    const saved = item('memory', { v: 3 }, '"m3"');
    const { host, prefs } = await ready(
      () => gone,
      () => json({ success: true, data: saved }, 201)
    );
    await prefs.save('memory', () => ({ v: 3 }));
    expect(host.sent[2]?.headers['if-none-match']).toBe('*');
  });

  it('gives up after the second 412, and on any other failure', async () => {
    const now = item('memory', { v: 9 }, '"m9"');
    const changed = () =>
      json({ success: false, error: { details: { current: now, etag: '"m9"' } } }, 412);
    const { host, prefs } = await ready(changed, changed, () => json({}, 500));
    await expect(prefs.save('memory', () => ({ v: 4 }))).rejects.toThrow('(412)');
    expect(host.sent).toHaveLength(3);
    await expect(prefs.save('memory', () => ({ v: 5 }))).rejects.toMatchObject({ status: 500 });
    expect(prefs.document('memory')).toEqual({ v: 9 });
  });

  it('a PUT that does not answer throws after the time-out: no second PUT, no change', async () => {
    vi.useFakeTimers();
    const hung = (_url: unknown, init?: RequestInit) =>
      new Promise<Response>((_ok, fail) =>
        init?.signal?.addEventListener('abort', () => fail(new Error('aborted')))
      );
    const { host, prefs } = await ready(hung);
    const saved = prefs.save('memory', () => ({ v: 7 }));
    const failed = expect(saved).rejects.toMatchObject({ status: 0 });
    await vi.advanceTimersByTimeAsync(4_000);
    await failed;
    expect(host.sent).toHaveLength(2);
    expect(prefs.document('memory')).toEqual({ v: 1 });
  });

  it('a host with no preferences route starts unavailable and asks nothing', async () => {
    const host = hostOf();
    const prefs = createPreferences(host.fetchImpl, 'unavailable');
    await prefs.load();
    expect(prefs.current().status).toBe('unavailable');
    expect(host.sent).toEqual([]);
  });

  it('reads and writes at the path of the host', async () => {
    const saved = () => json({ success: true, data: item('memory', { v: 2 }, '"m2"') });
    const host = hostOf(listed, saved);
    const prefs = createPreferences(host.fetchImpl, 'pending', '/api/account/prefs');
    await prefs.load();
    await prefs.save('memory', () => ({ v: 2 }));
    expect(host.sent.map((s) => `${s.method} ${s.url}`)).toEqual([
      'GET /api/account/prefs?limit=200',
      'PUT /api/account/prefs/memory',
    ]);
  });

  it('a 412 with no details is a failure, not a blind replay', async () => {
    const { host, prefs } = await ready(() => json({ success: false }, 412));
    await expect(prefs.save('memory', () => ({}))).rejects.toMatchObject({ status: 412 });
    expect(host.sent).toHaveLength(2);
  });
});
