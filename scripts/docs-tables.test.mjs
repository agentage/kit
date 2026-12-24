import { describe, expect, it } from 'vitest';
import { generatedPages, replaceBlock } from './docs-tables.mjs';
import { keyTable, rowsOf, typeOf } from './key-table.mjs';

const SCHEMA = {
  type: 'object',
  required: ['id'],
  properties: {
    id: { type: 'string', minLength: 1, maxLength: 9, description: 'The id.' },
    on: { anyOf: [{ type: 'boolean' }, { type: 'object', properties: { entry: {} } }] },
    list: { type: 'array', maxItems: 3, items: { type: 'object', properties: { n: {} } } },
    map: { type: 'object', additionalProperties: { type: 'object', properties: { v: {} } } },
    gone: { not: {} },
    kind: { enum: ['a', 'b'], default: 'a', description: 'a | b' },
  },
};

describe('the generated docs', () => {
  it('the committed pages equal what the schemas give (npm run docs)', async () => {
    for (const { page, committed, generated } of await generatedPages())
      expect(committed, page).toBe(generated);
  });

  it('every key of the tables has a meaning', async () => {
    for (const { generated, page } of await generatedPages())
      expect(generated, page).not.toMatch(/^\| `[^|]+\|[^|]*\|[^|]*\| +\|$/m);
  });

  it('a key path follows objects, unions, lists and maps', () => {
    expect(rowsOf(SCHEMA).map((row) => row.key)).toEqual([
      'id',
      'on',
      'on.entry',
      'list',
      'list[].n',
      'map',
      'map.<key>.v',
      'kind',
    ]);
  });

  it('a row has the type, the default or "required", and the meaning', () => {
    const lines = keyTable(SCHEMA).split('\n');
    expect(lines).toContain('| `id` | string 1 to 9 characters | required | The id. |');
    expect(lines).toContain('| `kind` | `a`, `b` | `"a"` | a \\| b |');
    expect(typeOf(SCHEMA.properties.on)).toBe('boolean or object');
    expect(typeOf(SCHEMA.properties.list)).toBe('list (up to 3) of object');
    expect(typeOf({ type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER })).toBe(
      'integer from 0'
    );
  });

  it('a key that only some forms of a union have is required in its form', () => {
    const form = (...keys) => ({
      type: 'object',
      required: keys,
      properties: Object.fromEntries(keys.map((key) => [key, {}])),
    });
    const rows = rowsOf({ anyOf: [form('title', 'path'), form('title', 'items')] });
    expect(rows.map((row) => row.fallback)).toEqual([
      'required',
      'required in its form',
      'required in its form',
    ]);
  });

  it('a block is replaced between its markers, and a missing marker throws', () => {
    const page = 'x\n<!-- generated t: npm run docs -->\nold\n<!-- end t -->\ny';
    expect(replaceBlock(page, 't', 'new')).toBe(
      'x\n<!-- generated t: npm run docs -->\n\nnew\n\n<!-- end t -->\ny'
    );
    expect(() => replaceBlock('x', 't', 'new')).toThrow('no block t');
  });
});
