import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { json } from '../../extension/src/test-support/packages.js';
import { startHarness, type Harness } from './test-support/daemon-harness.js';
import {
  fixturePackage,
  KEEPER_SECRETS,
  keeperPackage,
  nickPackage,
  readerPackage,
} from './test-support/shared-fixture.js';

let h: Harness;
type Outcome = { ok: boolean; value?: unknown; code?: string; message?: string };
type Row = { id: string; state: string; error?: string };

const ask = async (id: string, path: string, key: string) => {
  const res = await h.call('GET', `/api/${id}/${path}?key=${encodeURIComponent(key)}`);
  return (res.body as { data: Outcome }).data;
};
const add = async (dir: string) => h.call('POST', '/host/extensions', { source: dir });
const row = async (id: string) =>
  ((await h.call('GET', '/host/extensions')).body as { data: Row[] }).data.find((e) => e.id === id);
const patch = (body: unknown) => h.call('PATCH', '/host/values', body);

beforeEach(async () => {
  vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
  h = await startHarness();
  await writeFile(join(h.configDir, 'secrets.json'), json(KEEPER_SECRETS), { mode: 0o600 });
});
afterEach(async () => {
  await h.daemon.stop();
  vi.restoreAllMocks();
});

describe('the value API (D125.8)', () => {
  beforeEach(async () => {
    await add(await keeperPackage());
    await add(await readerPackage());
  });

  it('lists keys, types, values and sources per owner; a secret only by name and set state', async () => {
    const res = await h.call('GET', '/host/values');
    const text = JSON.stringify(res.body);
    expect(text).not.toContain('tok-1234');
    expect(text).not.toContain('pk-5678');
    const rows = (res.body as { data: { owner: string }[] }).data;
    expect(rows.map((r) => r.owner)).toEqual(['keeper', 'reader', 'shared']);
    expect(rows[0]).toMatchObject({
      settings: [
        { key: 'keeper.color', type: 'string', value: 'red', source: 'default', share: 'read' },
        { key: 'keeper.size', type: 'integer', value: 1, source: 'default' },
      ],
      secrets: [
        { key: 'keeper.token', set: true, share: 'read' },
        { key: 'keeper.private-key', set: true },
      ],
    });
    expect(rows[2]).toMatchObject({
      settings: [
        { key: 'shared.nick', value: 'friend', source: 'default', declaredBy: ['keeper'] },
      ],
      secrets: [{ key: 'shared.gh', set: false, declaredBy: ['keeper'] }],
    });
    expect((await h.call('GET', '/host/values?owner=nobody')).status).toBe(404);
  });

  it('sets and unsets qualified keys; the owner and each consumer whose values changed restart', async () => {
    const res = await patch({
      settings: { 'keeper.color': 'blue', 'shared.nick': 'bob' },
      secrets: { 'keeper.token': 'tok-9999', 'shared.gh': 'gh-4321' },
    });
    expect(res.status).toBe(200);
    expect(JSON.stringify(res.body)).not.toMatch(/tok-9999|gh-4321/);
    const done = (res.body as { data: { changed: string[]; restarted: Row[] } }).data;
    expect(done.restarted.map((r) => [r.id, r.state])).toEqual([
      ['keeper', 'running'],
      ['reader', 'running'],
    ]);
    expect(await ask('reader', 'setting', 'keeper.color')).toEqual({ ok: true, value: 'blue' });
    expect(await ask('reader', 'secret', 'keeper.token')).toEqual({ ok: true, value: 'tok-9999' });
    expect(await ask('keeper', 'setting', 'shared.nick')).toEqual({ ok: true, value: 'bob' });
    expect(await ask('keeper', 'secret', 'shared.gh')).toEqual({ ok: true, value: 'gh-4321' });
    await patch({ settings: { 'keeper.color': null } });
    expect(await ask('reader', 'setting', 'keeper.color')).toEqual({ ok: true, value: 'red' });
  });

  it('restarts only the rows whose resolved values changed', async () => {
    const res = await patch({ settings: { 'keeper.size': '5' } });
    const done = (res.body as { data: { restarted: Row[] } }).data;
    expect(done.restarted.map((r) => r.id)).toEqual(['keeper']);
    expect(await ask('keeper', 'setting', 'keeper.size')).toEqual({ ok: true, value: 5 });
  });

  it('refuses an undeclared key, a bad value and an unknown owner by name; no value in the error', async () => {
    const cases: [unknown, string][] = [
      [{ settings: { 'shared.nope': 'x' } }, 'INVALID_SETTING'],
      [{ settings: { 'keeper.size': 'x' } }, 'INVALID_SETTING'],
      [{ settings: { 'nobody.k': 'x' } }, 'INVALID_SETTING'],
      [{ settings: { nodot: 'x' } }, 'INVALID_SETTING'],
      [{ secrets: { 'keeper.nope': 'sec-7777' } }, 'INVALID_SECRET'],
      [{ secrets: { 'reader.token': 'sec-7777' } }, 'INVALID_SECRET'],
    ];
    for (const [body, code] of cases) {
      const res = await patch(body);
      expect([res.status, (res.body as { error: { code: string } }).error.code]).toEqual([
        400,
        code,
      ]);
      expect(JSON.stringify(res.body)).not.toContain('sec-7777');
    }
  });

  it('the old configure path restarts the consumers of the changed owner', async () => {
    await h.call('PATCH', '/host/extensions/keeper', { settings: { color: 'green' } });
    expect(await ask('reader', 'setting', 'keeper.color')).toEqual({ ok: true, value: 'green' });
  });
});

describe('shared keys and owners (D125.3)', () => {
  it('a later conflicting shared.<key> fails by name; the value API refuses that key', async () => {
    await add(await nickPackage('nick-a', { type: 'string', default: 'pal' }));
    await add(await nickPackage('nick-b', { type: 'integer', default: 3 }));
    expect(await row('nick-a')).toMatchObject({ state: 'running' });
    expect(await row('nick-b')).toMatchObject({
      state: 'failed',
      error: 'setting shared.nick: nick-a declares string, nick-b declares integer',
    });
    const res = await patch({ settings: { 'shared.nick': 'x' } });
    expect(res.body).toMatchObject({ error: { code: 'SHARED_CONFLICT' } });
  });

  it('different defaults: each sees its own until the shared bucket holds a value', async () => {
    await add(await nickPackage('nick-a', { type: 'string', default: 'pal' }));
    await add(await nickPackage('nick-c', { type: 'string', default: 'buddy' }));
    expect(await ask('nick-a', 'setting', 'shared.nick')).toEqual({ ok: true, value: 'pal' });
    expect(await ask('nick-c', 'setting', 'shared.nick')).toEqual({ ok: true, value: 'buddy' });
    await patch({ settings: { 'shared.nick': 'bob' } });
    expect(await ask('nick-a', 'setting', 'shared.nick')).toEqual({ ok: true, value: 'bob' });
    expect(await ask('nick-c', 'setting', 'shared.nick')).toEqual({ ok: true, value: 'bob' });
  });

  it('a consumer with no owner is kept failed by name, then starts when the owner is added', async () => {
    expect((await add(await readerPackage())).status).toBe(201);
    expect(await row('reader')).toMatchObject({
      state: 'failed',
      error: 'uses keeper.color: no extension keeper is installed',
    });
    await add(await keeperPackage());
    expect(await row('reader')).toMatchObject({ state: 'running' });
    expect(await ask('reader', 'setting', 'keeper.color')).toEqual({ ok: true, value: 'red' });
  });
});

describe('the redaction of used secrets', () => {
  it('a used secret value reads *** in the reason of a failed start', async () => {
    await add(await keeperPackage());
    const leaky = await fixturePackage(
      'leaky',
      { uses: { secrets: ['keeper.token'] } },
      {
        'dist/api/index.js':
          "export const create = (ctx) => { throw new Error('boom ' + ctx.secret('keeper.token')); };",
      }
    );
    const res = await add(leaky);
    expect(JSON.stringify(res.body)).not.toContain('tok-1234');
    expect(JSON.stringify(res.body)).toContain('boom ***');
  });
});
