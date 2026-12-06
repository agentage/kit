import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { json, tempPackage } from '../../../extension/src/test-support/packages.js';

// One api part for every fixture: each route answers { ok, value } or { ok: false, code, message }.
const API = `import { readdirSync } from 'node:fs';
const files = (() => { try { return readdirSync(process.env.AGENTAGE_SECRETS_DIR).sort(); } catch { return []; } })();
const outcome = async (fn) => { try { return { ok: true, value: await fn() }; } catch (err) { return { ok: false, code: err.code, message: err.message }; } };
let next = 1000;
const raw = (name, sql) => new Promise((resolve) => {
  const id = ++next;
  const on = (msg) => { if (msg && msg.id === id) { process.off('message', on); resolve(msg); } };
  process.on('message', on);
  process.send({ type: 'agentage:db', id, name, op: 'all', sql });
});
export const create = (ctx) => async (req, res, next) => {
  const q = Object.fromEntries(new URL(req.url, 'http://x').searchParams);
  const say = async (fn) => res.json({ success: true, data: await outcome(fn) });
  const params = q.params ? JSON.parse(q.params) : undefined;
  if (req.path === '/files') return say(() => files);
  if (req.path === '/setting') return say(() => ctx.setting(q.key));
  if (req.path === '/secret') return say(() => ctx.secret(q.key));
  if (req.path === '/sqlite') return say(() => import('node:sqlite').then(() => 'loaded'));
  if (req.path === '/raw') return say(() => raw(q.name, q.sql));
  if (req.path === '/blob') return say(async () => {
    const db = ctx.db(q.name);
    await db.run('INSERT INTO notes (body, data) VALUES (?, ?)', ['blob', new Uint8Array([1, 2, 255])]);
    const row = await db.get("SELECT data FROM notes WHERE body = 'blob'");
    return Array.from(row.data);
  });
  if (req.path === '/db') return say(() => q.op === 'batch' ? ctx.db(q.name).batch(params) : ctx.db(q.name)[q.op](q.sql, params));
  next();
};
`;

const manifestOf = (id: string, agentage: Record<string, unknown>) => ({
  name: `@agentage/extension-${id}`,
  version: '0.1.0',
  type: 'module',
  engines: { agentage: '^0.27' },
  agentage: { id, parts: { api: true }, ...agentage },
});

const packageOf = (
  id: string,
  agentage: Record<string, unknown>,
  more: Record<string, string> = {}
) =>
  tempPackage({
    'package.json': json(manifestOf(id, agentage)),
    'dist/api/index.js': API,
    ...more,
  });

// The owner: a shared setting, a shared secret, a database shared to write, one kept to itself.
export const KEEPER = {
  settings: {
    color: { type: 'string', default: 'red', share: 'read' },
    size: { type: 'integer', default: 1 },
    'shared.nick': { type: 'string', default: 'friend' },
  },
  secrets: [{ name: 'token', share: 'read' }, 'private-key', 'shared.gh'],
  databases: { notes: { share: 'write' }, vault: {} },
};

export const keeperPackage = () =>
  packageOf('keeper', KEEPER, {
    'migrations/sqlite/notes/001-init.sql':
      'CREATE TABLE notes (id INTEGER PRIMARY KEY, body TEXT, data BLOB);',
    'migrations/sqlite/vault/001-init.sql': 'CREATE TABLE vault (v TEXT);',
  });

// Uses a setting, a secret and the database to read.
export const readerPackage = () =>
  packageOf('reader', {
    uses: { settings: ['keeper.color'], secrets: ['keeper.token'], databases: ['keeper.notes'] },
  });

export const scribePackage = () =>
  packageOf('scribe', { uses: { databases: ['keeper.notes:write'] } });

// Declares no use: it sends the daemon a raw request for another extension's database.
export const lonerPackage = () => packageOf('loner', {});

export const nickPackage = (id: string, nick: Record<string, unknown>) =>
  packageOf(id, { settings: { 'shared.nick': nick } });

export const fixturePackage = packageOf;

// Values the owner needs to start (its api part mounts both own secrets).
export const KEEPER_SECRETS = { keeper: { token: 'tok-1234', 'private-key': 'pk-5678' } };

// An owner that shares one setting and one secret to read, and a consumer of the setting.
const GREETING = { type: 'string', default: 'hi', share: 'read' };
export const neighborPackage = () =>
  packageOf('neighbor', {
    settings: { greeting: GREETING },
    secrets: [{ name: 'token', share: 'read' }],
  });
export const visitorPackage = () =>
  packageOf('visitor', { uses: { settings: ['neighbor.greeting'] } });

// Rewrites the owner manifest on disk, as an author does before a reload.
export const setShare = async (dir: string, share: boolean) => {
  const file = join(dir, 'package.json');
  const pkg = JSON.parse(await readFile(file, 'utf8')) as {
    agentage: { settings: { greeting: Record<string, unknown> } };
  };
  pkg.agentage.settings.greeting = share ? GREETING : { type: 'string', default: 'hi' };
  await writeFile(file, JSON.stringify(pkg));
};
