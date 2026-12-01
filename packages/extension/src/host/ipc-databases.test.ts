import { EventEmitter } from 'node:events';
import { describe, expect, it } from 'vitest';
import { parentDatabases, type ParentChannel } from './ipc-databases.js';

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
