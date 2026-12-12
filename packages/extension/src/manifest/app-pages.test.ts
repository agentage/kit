import { describe, expect, it } from 'vitest';
import { declaredPages, isDeclaredPage, isKnownPage } from './app-pages.js';

const NAV = [
  { title: 'Overview', path: '' },
  { title: 'Guides', items: [{ title: 'Start', path: 'guide/start' }] },
];

describe('declared pages', () => {
  it('lists flat and group paths', () => {
    expect([...declaredPages(NAV)].sort()).toEqual(['', 'guide/start']);
    expect(declaredPages(undefined).size).toBe(0);
  });

  it('answers whether a path is declared, slashes ignored', () => {
    expect(isDeclaredPage(NAV, '/guide/start/')).toBe(true);
    expect(isDeclaredPage(NAV, '')).toBe(true);
    expect(isDeclaredPage(NAV, 'guide')).toBe(false);
  });
});

describe('known pages', () => {
  const app = { nav: NAV, pages: ['/theming', '/components/theming', '/components/*'] };

  it('with no pages key every path is a page', () => {
    expect(isKnownPage({ nav: NAV }, 'anything/at/all')).toBe(true);
    expect(isKnownPage({}, 'x')).toBe(true);
  });

  it('with the key: the root, the nav paths and the pages entries', () => {
    expect(isKnownPage({ pages: [] }, '')).toBe(true);
    expect(isKnownPage({ pages: [] }, 'x')).toBe(false);
    for (const ok of ['', '/', 'guide/start', 'theming', '/theming/', 'components/theming'])
      expect(isKnownPage(app, ok), ok).toBe(true);
    for (const no of ['guide', 'nope', 'theming/x', 'components', 'guide/start/x'])
      expect(isKnownPage(app, no), no).toBe(false);
  });

  it('/a/* allows each path below a/, not a itself; /* allows all', () => {
    expect(isKnownPage(app, 'components/forms')).toBe(true);
    expect(isKnownPage(app, 'components/forms/deep/er')).toBe(true);
    expect(isKnownPage(app, 'components')).toBe(false);
    expect(isKnownPage(app, 'componentsx/forms')).toBe(false);
    expect(isKnownPage({ pages: ['/*'] }, 'any/thing')).toBe(true);
  });

  it('a dot segment is never a page, not even below a wildcard', () => {
    for (const bad of ['components/../x', 'components/./a', '../theming', 'theming/..'])
      expect(isKnownPage(app, bad), bad).toBe(false);
  });

  it('a query or fragment does not change the answer', () => {
    expect(isKnownPage(app, 'theming?x=1#top')).toBe(true);
    expect(isKnownPage(app, 'nope?theming')).toBe(false);
  });
});
