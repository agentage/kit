import { describe, expect, it } from 'vitest';
import { applyOrder, movedIds, orderMapOf, orderOf, withOrder } from './app-order.js';

const row = (id: string, pinned?: boolean) => ({ id, app: { ...(pinned && { pinned }) } });
const ids = (rows: { id: string }[]) => rows.map((r) => r.id);

describe('the app order of the left panel', () => {
  it('reads only lists of ids, per host', () => {
    expect(orderMapOf(undefined)).toEqual({});
    expect(orderMapOf({ order: [] })).toEqual({});
    expect(orderMapOf({ order: { a: ['x', 1, 'y'], b: 'no' } })).toEqual({ a: ['x', 'y'], b: [] });
    expect(orderOf({ order: { a: ['x'] } }, 'b')).toEqual([]);
  });

  it('an empty list keeps the default order', () => {
    const rows = [row('a'), row('p', true), row('b')];
    expect(applyOrder(rows, [])).toBe(rows);
  });

  it('stored ids first, new apps after them in the default order, unknown ids ignored', () => {
    const rows = [row('a'), row('b'), row('c'), row('d')];
    expect(ids(applyOrder(rows, ['c', 'gone', 'a']))).toEqual(['c', 'a', 'b', 'd']);
  });

  it('pinned rows keep their places', () => {
    const rows = [row('p', true), row('a'), row('q', true), row('b')];
    expect(ids(applyOrder(rows, ['b', 'p', 'a']))).toEqual(['p', 'b', 'q', 'a']);
  });

  it('writes the order of one host and keeps the other keys', () => {
    const doc = { enabled: { a: false }, order: { other: ['x'] } };
    expect(withOrder(doc, 'here', ['b', 'a'])).toEqual({
      enabled: { a: false },
      order: { other: ['x'], here: ['b', 'a'] },
    });
    expect(withOrder({ enabled: {}, order: { here: ['a'] } }, 'here', [])).toEqual({
      enabled: {},
      order: {},
    });
  });

  it('moves an id to an index of the list without it', () => {
    expect(movedIds(['a', 'b', 'c'], 'a', 2)).toEqual(['b', 'c', 'a']);
    expect(movedIds(['a', 'b', 'c'], 'c', 0)).toEqual(['c', 'a', 'b']);
    expect(movedIds(['a', 'b', 'c'], 'b', 1)).toEqual(['a', 'b', 'c']);
  });
});
