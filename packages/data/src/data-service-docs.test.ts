import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { failOf } from './sql-route.js';
import { SqlBodySchema } from './limits.js';

const PAGE = readFileSync(join(import.meta.dirname, '../../../docs/data-service.md'), 'utf8');

const sectionOf = (title: string): string =>
  (PAGE.split(`\n### ${title}\n`)[1] ?? '').split(/\n##+ /)[0] ?? '';

const statusOf = (code: string): number =>
  failOf({ code: code as Parameters<typeof failOf>[0]['code'], message: '' }).status;

describe('docs/data-service.md', () => {
  it('lists the keys of the SQL call and its operations', () => {
    const [keys, ops] = sectionOf('The SQL call').split('The answer is');
    const names = [...(keys ?? '').matchAll(/^\| `(\w+)` /gm)].map((m) => m[1]);
    expect(names.toSorted()).toEqual(Object.keys(SqlBodySchema.shape).toSorted());
    const documented = [...(ops ?? '').matchAll(/^\| `(\w+)` /gm)].map((m) => m[1]);
    expect(documented.slice(1)).toEqual(SqlBodySchema.shape.op.options);
  });

  it('gives each refusal of a SQL call the status that the service sends', () => {
    const rows = sectionOf('Errors').matchAll(/^\| (\d{3}) +\| ([^|]+)\|/gm);
    const byCode = new Map(
      [...rows].flatMap(([, status, codes]) =>
        [...(codes ?? '').matchAll(/`(\w+)`/g)].map((m) => [m[1], Number(status)] as const)
      )
    );
    const sql = ['BAD_SQL', 'NO_TRANSACTION', 'BAD_NAME', 'NOT_ALLOWED', 'READ_ONLY'];
    for (const code of [...sql, 'TOO_LARGE', 'QUOTA', 'BUSY', 'UNDECLARED', 'UNAVAILABLE'])
      expect(byCode.get(code), code).toBe(statusOf(code));
    expect(statusOf('TIMEOUT')).toBe(503);
  });
});
