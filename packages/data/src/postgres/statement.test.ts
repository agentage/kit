import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { livePg, pgFixture, type PgFixture } from '../test-support/postgres.js';
import { leadingText, serverChecked } from '@agentage/extension/internal';

const live = livePg(3);
let fx: PgFixture;
const SELECT = 'select 1';
const gateSees = (text: string) => leadingText(text) === SELECT;
// Each character postgres might skip: ASCII, and every space JavaScript's \s knows.
const CHARS = [
  ...Array.from({ length: 127 }, (_, i) => String.fromCharCode(i + 1)),
  ...'\u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a',
  ...'\u2028\u2029\u202f\u205f\u3000\ufeff',
];
const TOKENS = ['/*', '*/', '--', '\r', '\n', '\f', '\v', ' ', '\t', ';', '/', '*', '-', 'x'];
const prefixes = (depth: number): string[] =>
  depth === 0 ? [''] : prefixes(depth - 1).flatMap((p) => [p, ...TOKENS.map((t) => p + t)]);
const codeOf = (p: Promise<unknown>) =>
  p.then(
    () => 'none',
    (e: { code?: string; message?: string }) => `${e.code}: ${e.message}`
  );

describe('the statement gate skips what the postgres lexer skips', () => {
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
});

describe.runIf(live)('the statement gate against a real postgres', () => {
  let client: pg.Client;
  beforeAll(async () => {
    fx = await pgFixture(1);
    client = new pg.Client(fx.appUrl);
    await client.connect();
  });
  afterAll(async () => {
    await client?.end();
    await fx?.drop();
  });
  const serverSees = (text: string) =>
    client.query({ text, queryMode: 'extended' } as pg.QueryConfig).then(
      (r) => r.command === 'SELECT',
      () => false
    );

  it('each character, alone and after a line comment: the gate and postgres agree', async () => {
    const texts = CHARS.flatMap((c) => [c + SELECT, `--x${c}${SELECT}`, `/*${c}*/${SELECT}`]);
    const differ: string[] = [];
    for (const text of texts) if (gateSees(text) !== (await serverSees(text))) differ.push(text);
    expect(differ).toEqual([]);
  });

  it('every mix of up to three comment and space tokens: the gate and postgres agree', async () => {
    const differ: string[] = [];
    for (const p of new Set(prefixes(3)))
      if (gateSees(p + SELECT) !== (await serverSees(p + SELECT))) differ.push(p);
    expect(differ).toEqual([]);
  });

  it('the \\r attack is refused; the server check refuses it even past the gate', async () => {
    const leak = `--\rDO $$ declare s text := ''; r record; begin
      for r in explain select * from notes loop s := s || r."QUERY PLAN"; end loop;
      raise exception 'LEAK %', s; end $$ /*\nselect */`;
    const run = (sql: string) => fx.pools.runCall(fx.target, 'usr_a', 'write', { op: 'all', sql });
    expect(await codeOf(run(leak))).toMatch(/^NOT_ALLOWED: the data service runs only/);
    expect(await codeOf(run('--\rcommit /*\nselect */'))).toMatch(/^NO_TRANSACTION/);
    const past = (sql: string) =>
      codeOf(fx.pools.runAs(fx.target, 'usr_a', 'write', (q) => serverChecked(q, sql, 0)));
    for (const sql of [leak, 'explain select 1', 'commit', "alter role current_user set x.y = '1'"])
      expect(await past(sql)).toMatch(/^BAD_SQL: syntax error at or near/);
    expect(await past('select $1')).toBe('none');
  });
});
