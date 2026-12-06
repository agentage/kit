// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { navigate, parseRoute, setAside, viewOf } from './router.js';

describe('router', () => {
  it('parses the id, the page and the reserved aside key', () => {
    expect(parseRoute('/', '')).toEqual({
      id: '',
      page: '',
      aside: null,
      app: { path: '', query: {} },
    });
    expect(parseRoute('/probe/home/x', '?details=1&tab=2')).toEqual({
      id: 'probe',
      page: 'home/x',
      aside: 'details',
      app: { path: 'home/x', query: { details: '1', tab: '2' } },
    });
    expect(parseRoute('/probe', '?details=0&other=1').aside).toBeNull();
    expect(parseRoute('/probe', '?inbox=1').aside).toBe('inbox');
  });

  it('a host with a primary: a path of no other row is a page of the primary, / included (D5)', () => {
    const host = { ids: ['a', 'b'], primary: 'a' };
    expect(viewOf(parseRoute('/connect', ''), host)).toMatchObject({ id: 'a', page: 'connect' });
    expect(viewOf(parseRoute('/', '?details=1'), host)).toMatchObject({
      id: 'a',
      page: '',
      aside: 'details',
      app: { path: '', query: { details: '1' } },
    });
    expect(viewOf(parseRoute('/docs/connect', ''), host)).toMatchObject({
      id: 'a',
      page: 'docs/connect',
    });
    expect(viewOf(parseRoute('/nope', ''), host)).toMatchObject({ id: 'a', page: 'nope' });
  });

  it('a path of another row, or of a name the host keeps, keeps the row form', () => {
    const host = { ids: ['a', 'b'], primary: 'a' };
    expect(viewOf(parseRoute('/b', ''), host)).toMatchObject({ id: 'b', page: '' });
    expect(viewOf(parseRoute('/b/x', ''), host)).toMatchObject({ id: 'b', page: 'x' });
    expect(viewOf(parseRoute('/api/x', ''), host)).toMatchObject({ id: 'api', page: 'x' });
    expect(viewOf(parseRoute('/health', ''), host)).toMatchObject({ id: 'health', page: '' });
  });

  it('no host: the raw route stands, and it is the same object', () => {
    const raw = parseRoute('/connect', '');
    expect(viewOf(raw)).toBe(raw);
    expect(raw).toMatchObject({ id: 'connect', page: '' });
  });

  it('pushes a path, sets and clears the aside key and keeps other query values', () => {
    navigate('/probe/home?tab=2');
    expect(location.pathname).toBe('/probe/home');
    const length = history.length;
    navigate('/probe/home?tab=2');
    expect(history.length).toBe(length);
    setAside('details');
    expect(location.search).toBe('?tab=2&details=1');
    setAside('inspect');
    expect(location.search).toBe('?tab=2&inspect=1');
    setAside(null);
    expect(location.search).toBe('?tab=2');
    navigate('/fixture');
    setAside(null);
    expect(location.search).toBe('');
  });
});
