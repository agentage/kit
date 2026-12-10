import { describe, expect, it } from 'vitest';
import { pendingOf, shaOf } from './pg-ledger.js';

const file = (name: string, sql = name) => ({ name, sql });
const thrown = (fn: () => unknown): { code?: string; message?: string } => {
  try {
    fn();
    return {};
  } catch (err) {
    return err as { code?: string; message?: string };
  }
};

describe('the ledger rule', () => {
  it('gives the files that are not applied, in name order', () => {
    const files = [file('003-c.sql'), file('001-a.sql'), file('002-b.sql')];
    const done = new Map([['001-a.sql', shaOf('001-a.sql')]]);
    expect(pendingOf(files, done)).toEqual([file('002-b.sql'), file('003-c.sql')]);
    expect(pendingOf([], done)).toEqual([]);
  });

  it('refuses a file that changed, and a new file that sorts before an applied one', () => {
    const applied = new Map([['001-a.sql', shaOf('001-a.sql')]]);
    expect(thrown(() => pendingOf([file('001-a.sql', 'changed')], applied))).toMatchObject({
      code: 'CONFLICT',
      message: 'migration 001-a.sql changed after it was applied',
    });
    expect(thrown(() => pendingOf([file('000-new.sql')], applied))).toMatchObject({
      code: 'CONFLICT',
      message: 'migration 000-new.sql sorts before the applied 001-a.sql',
    });
    // A new file that sorts after the last one runs.
    expect(pendingOf([file('001-a.sql'), file('002-b.sql')], applied)).toEqual([file('002-b.sql')]);
  });

  it('hashes the text of a file', () => {
    expect(shaOf('select 1')).toMatch(/^[0-9a-f]{64}$/);
    expect(shaOf('select 1')).not.toBe(shaOf('select 2'));
  });
});
