import { randomUUID } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { cleanStages, storeMigrations } from './migration-store.js';

const one = [{ name: '001-t.sql', sql: 'SELECT 1;' }];
const stored = (dataDir: string, ext = 'notes') =>
  storeMigrations(dataDir, [ext, 'lite'], one, async () => undefined);

describe('the staging folders that a crash left', () => {
  it('go at a start, and only they go', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'agentage-stage-'));
    await stored(dataDir);
    const ext = join(dataDir, '_migrations', 'notes');
    // The crash came after the sql folder and the database of the staging folder were made.
    const id = randomUUID();
    mkdirSync(join(ext, `.stage-${id}`, 'sql'), { recursive: true });
    writeFileSync(join(ext, `.stage-${id}`, 'db.sqlite'), 'not a database');
    // A name that is not a staging name stays, and so does the target of a link of that name.
    mkdirSync(join(ext, '.stage-not-a-uuid'));
    mkdirSync(join(dataDir, 'outside'));
    const link = `.stage-${randomUUID()}`;
    symlinkSync(join(dataDir, 'outside'), join(ext, link));
    expect(await cleanStages(dataDir)).toEqual({
      removed: [
        expect.stringMatching(/^notes\/\.stage-/),
        expect.stringMatching(/^notes\/\.stage-/),
      ],
      failed: [],
    });
    expect(readdirSync(ext).sort()).toEqual(['.stage-not-a-uuid', 'lite']);
    expect(existsSync(join(ext, 'lite', '001-t.sql'))).toBe(true);
    expect(existsSync(join(dataDir, 'outside'))).toBe(true);
    expect(await cleanStages(dataDir)).toEqual({ removed: [], failed: [] });
  });

  it('one folder that cannot go stops nothing: the others go, and it is named', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'agentage-stage-'));
    await stored(dataDir);
    await stored(dataDir, 'tasks');
    const [notes, tasks] = [
      join(dataDir, '_migrations', 'notes'),
      join(dataDir, '_migrations', 'tasks'),
    ];
    const [kept, gone] = [randomUUID(), randomUUID()];
    mkdirSync(join(notes, `.stage-${kept}`));
    mkdirSync(join(tasks, `.stage-${gone}`));
    // No write on the folder of notes: its staging folder cannot go.
    chmodSync(notes, 0o500);
    try {
      expect(await cleanStages(dataDir)).toEqual({
        removed: [`tasks/.stage-${gone}`],
        failed: [`notes/.stage-${kept}`],
      });
      expect(existsSync(join(notes, `.stage-${kept}`))).toBe(true);
      expect(existsSync(join(tasks, `.stage-${gone}`))).toBe(false);
    } finally {
      chmodSync(notes, 0o700);
    }
  });

  it('are none without the folder, and a link in its place is not followed', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'agentage-stage-'));
    expect(await cleanStages(dataDir)).toEqual({ removed: [], failed: [] });
    const elsewhere = mkdtempSync(join(tmpdir(), 'agentage-stage-elsewhere-'));
    mkdirSync(join(elsewhere, 'notes', `.stage-${randomUUID()}`), { recursive: true });
    symlinkSync(elsewhere, join(dataDir, '_migrations'));
    expect(await cleanStages(dataDir)).toEqual({ removed: [], failed: [] });
    expect(readdirSync(join(elsewhere, 'notes'))).toHaveLength(1);
  });
});
