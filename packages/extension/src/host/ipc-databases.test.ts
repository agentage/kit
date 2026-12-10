import { EventEmitter } from 'node:events';
import { describe, expect, it } from 'vitest';
import { childDatabases, parentDatabases, type ParentChannel } from './ipc-databases.js';

type Sent = { id: number; name: string; op: string; sql?: string };

// The daemon's end: answer decides each reply; send can also fail as a closed channel does.
const daemonOf = (answer: (msg: Sent) => object | undefined, sendFails = false) => {
  const emitter = new EventEmitter();
  const sent: Sent[] = [];
  const channel: ParentChannel = {
    send: (msg, done) => {
      sent.push(msg as Sent);
      if (sendFails) return done?.(new Error('channel closed'));
      const reply = answer(msg as Sent);
      if (reply)
        setImmediate(() =>
          emitter.emit('message', { type: 'agentage:db', id: (msg as Sent).id, ...reply })
        );
      done?.(null);
    },
    on: (event, fn) => emitter.on(event, fn),
    once: (event, fn) => emitter.once(event, fn),
  };
  return { channel, emitter, sent };
};

describe('ctx.db() of a sealed child', () => {
  it('sends each call by name and op, and returns the daemon value', async () => {
    const d = daemonOf((m) => ({
      ok: true,
      value: m.op === 'all' ? [{ n: 1 }] : { changes: 2, lastInsertRowid: 3 },
    }));
    const db = parentDatabases(d.channel, { notes: 'own', 'keeper.notes': 'read' })('notes');
    expect(db.mode).toBe('own');
    // The admin door needs the data service: a child of the daemon has none.
    expect(() => db.admin('t', { user: 'u' })).toThrow(
      expect.objectContaining({ code: 'LOCAL_ADMIN' })
    );
    expect(await db.all('SELECT 1')).toEqual([{ n: 1 }]);
    expect(await db.run('UPDATE t SET x = 1')).toEqual({ changes: 2, lastInsertRowid: 3 });
    await db.batch([{ sql: 'DELETE FROM t' }]);
    expect(d.sent.map((m) => [m.name, m.op])).toEqual([
      ['notes', 'all'],
      ['notes', 'run'],
      ['notes', 'batch'],
    ]);
    d.emitter.emit('message', { type: 'ready', port: 1 });
    d.emitter.emit('message', { type: 'agentage:db', id: 999, ok: true, value: 1 });
  });

  it('throws the daemon refusal as a SharedError with its code', async () => {
    const d = daemonOf(() => ({ ok: false, code: 'UNDECLARED', message: 'database x: no' }));
    const db = parentDatabases(d.channel, {})('x');
    expect(db.mode).toBe('read');
    await expect(db.get('SELECT 1')).rejects.toMatchObject({
      name: 'SharedError',
      code: 'UNDECLARED',
    });
  });

  it('fails UNAVAILABLE when the channel is closed or the daemon goes, TIMEOUT with no answer', async () => {
    const closed = parentDatabases(daemonOf(() => undefined, true).channel, {})('x');
    await expect(closed.all('SELECT 1')).rejects.toMatchObject({ code: 'UNAVAILABLE' });
    const d = daemonOf(() => undefined);
    const gone = parentDatabases(d.channel, {})('x').all('SELECT 1');
    d.emitter.emit('disconnect');
    await expect(gone).rejects.toMatchObject({ code: 'UNAVAILABLE' });
    const silent = parentDatabases(daemonOf(() => undefined).channel, {}, 10)('x');
    await expect(silent.all('SELECT 1')).rejects.toMatchObject({ code: 'TIMEOUT' });
  });
});

describe('ctx.db() of a child with a git database', () => {
  it('gives the folder the daemon named, and no call goes through the channel', async () => {
    const d = daemonOf(() => ({ ok: true, value: [] }));
    const provider = childDatabases(
      d.channel,
      { notes: 'own', vaults: 'own', 'other.files': 'read' },
      { vaults: '/data/u/memory/git/vaults', 'other.files': '/data/u_o/other/git/files' }
    );
    const vaults = provider('vaults');
    expect(vaults.mode).toBe('own');
    expect(vaults.remote).toBeUndefined();
    expect(vaults.git?.cwd).toBe('/data/u/memory/git/vaults');
    expect(vaults.git?.env).toMatchObject({
      HOME: '/data/u/memory/git/vaults',
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_TERMINAL_PROMPT: '0',
    });
    // A dump of the handle shows no env.
    expect(JSON.stringify(vaults.git)).not.toContain('GIT_');
    await expect(vaults.all('SELECT 1')).rejects.toMatchObject({ code: 'NOT_ALLOWED' });
    expect(d.sent).toEqual([]);
    // A database of another engine, or a used git one, still goes through the channel.
    expect(await provider('notes').all('SELECT 1')).toEqual([]);
    expect(await provider('other.files').all('SELECT 1')).toEqual([]);
    expect(d.sent.map((m) => m.name)).toEqual(['notes', 'other.files']);
  });
});
