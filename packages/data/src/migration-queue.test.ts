import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { storeMigrations } from './migration-store.js';
import { until } from './test-support/until.js';

describe('the serial queue of one database', () => {
  it('holds four migrate calls; the fifth is BUSY at once, and the queue drains', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'agentage-queue-'));
    const release: (() => void)[] = [];
    const validate = () => new Promise<void>((done) => release.push(done));
    const set = (n: number) =>
      Array.from({ length: n }, (_, at) => ({ name: `00${at + 1}-t.sql`, sql: `SELECT ${at};` }));
    const call = (n: number) => storeMigrations(dataDir, ['notes', 'lite'], set(n), validate);
    const first = [1, 2, 3, 4].map(call);
    await expect(call(5)).rejects.toMatchObject({ code: 'BUSY' });
    for (let at = 0; at < 4; at++) {
      await until(() => release.length > at);
      release[at]?.();
    }
    expect((await Promise.allSettled(first)).map((r) => r.status)).toEqual(
      Array(4).fill('fulfilled')
    );
    release.length = 0;
    const again = call(5);
    await until(() => release.length === 1);
    release[0]?.();
    await expect(again).resolves.toMatchObject({ changed: true });
  });
});
