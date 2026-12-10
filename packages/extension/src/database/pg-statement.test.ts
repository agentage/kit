import { describe, expect, it, vi } from 'vitest';
import { PARSERS, TEXT } from './pg-parsers.js';
import { leadingText, pgErrorOf, runStatement, transactionControl } from './pg-statement.js';
import { SharedError } from '../shared/shared-error.js';

const SELECT = 'select 1';
const gateSees = (text: string) => leadingText(text) === SELECT;

describe('the statement gate of postgres', () => {
  it.each([
    ['\r', true],
    ['\v', true],
    ['\f', true],
    [';', true],
    ['\u00a0', false],
    ['\u2028', false],
    ['--x\r', true],
    ['--x\f', false],
  ])('%j before select 1', (prefix, skipped) => expect(gateSees(prefix + SELECT)).toBe(skipped));

  it('a line comment ends at \\r: the \\r attack shows its real first word', () => {
    expect(leadingText('--\rexplain select 1 /*\nselect */')).toMatch(/^explain/);
    expect(leadingText('select$1')).toBe('select$1');
  });

  it('reads past nested and unclosed comments as the postgres lexer does', () => {
    expect(leadingText(' /* a /* b */ c */\n-- d\n  select 1')).toBe('select 1');
    expect(leadingText('/* never closed select 1')).toBe('');
    expect(leadingText('-- only a comment')).toBe('');
  });

  it('finds transaction control after comments, not inside a select', () => {
    const nested = ['/* /* */ */ commit', '/*/ x */ end', '/* a */ -- b\n /* c /* d */ */ begin'];
    for (const sql of [
      'BEGIN',
      '/* a */ commit',
      '-- a\n end',
      'prepare  transaction x',
      'Abort',
      ...nested,
    ])
      expect(transactionControl(sql)).toBe(true);
    for (const sql of ['select 1', "select 'commit'", 'beginning', 'prepare p as select 1'])
      expect(transactionControl(sql)).toBe(false);
  });
});

describe('runStatement', () => {
  // A driver that answers by text: no rows for a text with "empty", two else.
  const driver = () =>
    vi.fn(async (text: string) => ({
      rows: text.includes('empty') ? [] : [{ a: 1 }, { a: 2 }],
      rowCount: 2,
      command: 'SELECT',
    }));

  it('refuses a statement that is not DML, and a tag that is not, after it runs', async () => {
    const ran = vi.fn(async () => ({ rows: [], rowCount: 0, command: 'ALTER' }));
    for (const sql of ['explain select 1', 'do $$ begin end $$', '/* /* */ */ alter role x', ''])
      await expect(runStatement(ran, { op: 'run', sql })).rejects.toMatchObject({
        code: 'NOT_ALLOWED',
      });
    expect(ran).not.toHaveBeenCalled();
    await expect(runStatement(ran, { op: 'all', sql: '(select 1)' })).rejects.toMatchObject({
      code: 'NOT_ALLOWED',
    });
    await expect(runStatement(ran, { op: 'all', sql: 'commit' })).rejects.toMatchObject({
      code: 'NO_TRANSACTION',
    });
  });

  it('answers all, get, run and batch as the data service does', async () => {
    const ran = driver();
    expect(await runStatement(ran, { op: 'all', sql: 'select a' })).toEqual([{ a: 1 }, { a: 2 }]);
    expect(await runStatement(ran, { op: 'get', sql: 'select a' })).toEqual({ a: 1 });
    expect(await runStatement(ran, { op: 'get', sql: 'select empty' })).toBeNull();
    expect(await runStatement(ran, { op: 'run', sql: 'select a' })).toEqual({ changes: 2 });
    expect(
      await runStatement(ran, {
        op: 'batch',
        steps: [{ sql: 'select a', params: [1] }, { sql: 'select empty' }],
      })
    ).toEqual({ results: [{ changes: 2 }, { changes: 2 }] });
    // The server sees each statement before it runs: prepared by the number of its step.
    expect(ran.mock.calls.map(([text]) => text)).toEqual([
      'prepare agentage_check_0 as select a',
      'select a',
      'prepare agentage_check_0 as select a',
      'select a',
      'prepare agentage_check_0 as select empty',
      'select empty',
      'prepare agentage_check_0 as select a',
      'select a',
      'prepare agentage_check_0 as select a',
      'select a',
      'prepare agentage_check_1 as select empty',
      'select empty',
    ]);
  });

  it('takes positional parameters only, and needs the sql of a call', async () => {
    const ran = driver();
    await expect(
      runStatement(ran, { op: 'all', sql: 'select $1', params: { one: 1 } })
    ).rejects.toMatchObject({
      code: 'BAD_SQL',
    });
    await expect(runStatement(ran, { op: 'get' })).rejects.toMatchObject({ code: 'BAD_SQL' });
  });
});

describe('the value parsers', () => {
  it('gives bool and the numbers of the cloud, and the text of all the rest', () => {
    expect([
      PARSERS[16]?.('t'),
      PARSERS[21]?.('7'),
      PARSERS[23]?.('-7'),
      PARSERS[26]?.('42'),
      PARSERS[20]?.('9007199254740991'),
      PARSERS[20]?.('9007199254740992'),
      PARSERS[20]?.('9007199254740993'),
      PARSERS[700]?.('1.5'),
      PARSERS[701]?.('Infinity'),
    ]).toEqual([
      true,
      7,
      -7,
      42,
      9007199254740991,
      9007199254740992n,
      9007199254740993n,
      1.5,
      'Infinity',
    ]);
    // Each driver keeps its own bytea; every other type is its text.
    expect(PARSERS[17]).toBeUndefined();
    expect(PARSERS[1082] ?? TEXT('2026-12-10')).toBe('2026-12-10');
  });
});

describe('pgErrorOf', () => {
  it('keeps the code of a refusal, names TIMEOUT, and gives the rest BAD_SQL', () => {
    expect(
      pgErrorOf({ code: '25006', message: 'cannot execute UPDATE in a read-only transaction' })
    ).toMatchObject({ code: 'READ_ONLY' });
    expect(
      pgErrorOf({ code: '42501', message: 'permission denied for table notes' })
    ).toMatchObject({
      code: 'NOT_ALLOWED',
    });
    expect(
      pgErrorOf({ code: '57014', message: 'canceling statement due to statement timeout' })
    ).toMatchObject({ code: 'TIMEOUT' });
    expect(pgErrorOf(new Error('Connection terminated due to connection timeout'))).toMatchObject({
      code: 'TIMEOUT',
    });
    expect(pgErrorOf({ code: '42P01', message: 'relation "nope" does not exist' })).toEqual(
      new SharedError('BAD_SQL', 'relation "nope" does not exist')
    );
    expect(pgErrorOf(new Error('boom')).message).toBe('boom');
  });

  it('passes a SharedError through, and cuts a message to 1 KiB', () => {
    const kept = new SharedError('UNAVAILABLE', 'kept');
    expect(pgErrorOf(kept)).toBe(kept);
    expect(pgErrorOf({ code: '22P02', message: 'x'.repeat(5000) })).toMatchObject({
      code: 'BAD_SQL',
      message: 'x'.repeat(1024),
    });
  });
});
