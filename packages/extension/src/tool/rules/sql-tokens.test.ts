import { describe, expect, it } from 'vitest';
import { statements, tokenize } from './sql-tokens.js';

const words = (sql: string) => tokenize(sql).map((t) => t.text);
const code = (sql: string) => tokenize(sql).flatMap((t) => (t.kind === 'word' ? [t.text] : []));

describe('tokenize', () => {
  it('lowers words and keeps strings and quoted names whole', () => {
    expect(words(`SELECT 'It''s', "Mixed Case"`)).toEqual(['select', "It's", ',', 'Mixed Case']);
  });

  it('skips a keyword inside a string, a line comment and a block comment', () => {
    const sql = `select 'truncate'; -- truncate x\n/* truncate /* nested truncate */ y */ select 1`;
    expect(code(sql)).not.toContain('truncate');
    expect(code(sql)).toEqual(['select', 'select', '1']);
  });

  it('does not treat -- or /* inside a string as a comment', () => {
    expect(code(`select '--', 'a /*'; truncate t`)).toContain('truncate');
  });

  it('scans inside a dollar-quoted body, a tagged one and a nested one', () => {
    const sql = `do $$ begin truncate t; end $$;\ncreate function f() as $f$ select $$ x $$; truncate u $f$`;
    expect(
      tokenize(sql)
        .filter((t) => t.text === 'truncate')
        .map((t) => t.line)
    ).toEqual([1, 2]);
  });

  it('keeps an apostrophe in a dollar body from reaching the code after it', () => {
    expect(code(`select $$ don't $$; truncate t`)).toContain('truncate');
  });

  it('is not fooled by a $1 parameter and counts lines', () => {
    expect(tokenize('select $1;\n\n  drop x').map((t) => [t.text, t.line])).toContainEqual([
      'drop',
      3,
    ]);
  });

  it('survives an unterminated string, comment and dollar run', () => {
    expect(() => tokenize(`select 'a`)).not.toThrow();
    expect(() => tokenize('/* a')).not.toThrow();
    expect(() => tokenize('do $$ a')).not.toThrow();
  });

  it('splits statements on semicolons', () => {
    expect(statements(tokenize('a; b c;; d')).map((s) => s.length)).toEqual([1, 2, 1]);
  });
});
