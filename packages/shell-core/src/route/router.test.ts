// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { navigate, pageHref, parseRoute, setTab, viewOf } from './router.js';

describe('router', () => {
  it('parses the id, the page and the tab key', () => {
    expect(parseRoute('/', '')).toEqual({
      id: '',
      page: '',
      tab: null,
      app: { path: '', query: {} },
    });
    expect(parseRoute('/probe/home/x', '?tab=history:a/b.md&q=2')).toEqual({
      id: 'probe',
      page: 'home/x',
      tab: 'history:a/b.md',
      app: { path: 'home/x', query: { tab: 'history:a/b.md', q: '2' } },
    });
    expect(parseRoute('/probe', '?tab=&other=1').tab).toBeNull();
    expect(parseRoute('/probe', '?tab=inbox').tab).toBe('inbox');
  });

  it('a host with a primary: a path of no other row is a page of the primary, / included (D5)', () => {
    const host = { ids: ['a', 'b'], primary: 'a' };
    expect(viewOf(parseRoute('/connect', ''), host)).toMatchObject({ id: 'a', page: 'connect' });
    expect(viewOf(parseRoute('/', '?tab=details'), host)).toMatchObject({
      id: 'a',
      page: '',
      tab: 'details',
      app: { path: '', query: { tab: 'details' } },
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

  it('pageHref (D5): bare where the host serves it bare, the row form otherwise', () => {
    const host = { ids: ['a', 'b'], primary: 'a' };
    expect(pageHref('a', '', host)).toBe('/');
    expect(pageHref('a', 'connect', host)).toBe('/connect');
    expect(pageHref('a', 'guide/start', host)).toBe('/guide/start');
    expect(pageHref('a', 'docs/connect', host)).toBe('/docs/connect');
    // a page over a row id, over the primary's own id, or over a kept name: the row form
    expect(pageHref('a', 'b/x', host)).toBe('/a/b/x');
    expect(pageHref('a', 'a', host)).toBe('/a/a');
    expect(pageHref('a', 'api/kit', host)).toBe('/a/api/kit');
    expect(pageHref('a', 'robots.txt', host)).toBe('/a/robots.txt');
  });

  it('pageHref: another row and no host keep the row form of today', () => {
    const host = { ids: ['a', 'b'], primary: 'a' };
    expect(pageHref('b', '', host)).toBe('/b/');
    expect(pageHref('b', 'x', host)).toBe('/b/x');
    expect(pageHref('a', 'connect')).toBe('/a/connect');
    expect(pageHref('a', '')).toBe('/a/');
  });

  it('no host: the raw route stands, and it is the same object', () => {
    const raw = parseRoute('/connect', '');
    expect(viewOf(raw)).toBe(raw);
    expect(raw).toMatchObject({ id: 'connect', page: '' });
  });

  it('pushes a path; the tab key pushes or replaces, keeps other values and skips no change', () => {
    navigate('/probe/home?q=2');
    expect(location.pathname).toBe('/probe/home');
    const length = history.length;
    navigate('/probe/home?q=2');
    expect(history.length).toBe(length);
    setTab('details', true);
    expect(location.search).toBe('?q=2&tab=details');
    expect(history.length).toBe(length + 1);
    setTab('details', true);
    expect(history.length).toBe(length + 1);
    setTab('history:a.md');
    expect(location.search).toBe('?q=2&tab=history%3Aa.md');
    expect(history.length).toBe(length + 1);
    setTab(null);
    expect(location.search).toBe('?q=2');
    navigate('/fixture');
    setTab(null);
    expect(location.search).toBe('');
  });
});
