import { describe, expect, it } from 'vitest';
import { activeItem, filterNav, hasItem, knownPage } from './nav.js';

const GROUPS = [
  {
    id: 'g0',
    title: 'Guides',
    items: [
      { title: 'Overview', path: '' },
      { title: 'Getting started', path: 'guide/start' },
    ],
  },
  {
    id: 'g1',
    title: 'API',
    items: [
      { title: 'Kit routes', path: 'api/kit' },
      { title: 'Kit routes, one', path: 'api/kit/0' },
    ],
  },
];

describe('nav helpers', () => {
  it('activeItem is the longest owning path; the empty path only matches the root', () => {
    expect(activeItem(GROUPS, 'api/kit/0')).toBe('api/kit/0');
    expect(activeItem(GROUPS, 'api/kit/9')).toBe('api/kit');
    expect(activeItem(GROUPS, '')).toBe('');
    expect(activeItem(GROUPS, 'other')).toBeNull();
  });

  it('activeItem matches a prefix only at a / boundary', () => {
    expect(activeItem(GROUPS, 'api/kitten')).toBeNull();
    expect(activeItem(GROUPS, 'guide/start/')).toBe('guide/start');
  });

  it('filterNav matches item titles in any case and drops empty groups', () => {
    expect(filterNav(GROUPS, 'GETTING').map((g) => g.title)).toEqual(['Guides']);
    expect(filterNav(GROUPS, 'GETTING')[0]?.items).toHaveLength(1);
    expect(filterNav(GROUPS, 'nothing')).toEqual([]);
    expect(filterNav(GROUPS, '  ')).toBe(GROUPS);
  });

  it('filterNav keeps every item of a group whose title matches', () => {
    expect(filterNav(GROUPS, 'api')[0]?.items).toHaveLength(2);
  });

  it('hasItem finds the group of a path', () => {
    expect(hasItem(GROUPS[1]!, 'api/kit')).toBe(true);
    expect(hasItem(GROUPS[0]!, 'api/kit')).toBe(false);
    expect(hasItem(GROUPS[0]!, null)).toBe(false);
  });
});

describe('knownPage', () => {
  const nav = [{ title: 'Guides', items: [{ title: 'Start', path: 'guide/start' }] }];
  const app = { nav, pages: ['/theming', '/c/*'] };

  it('with pages: the root, the nav paths, the entries and each path below a /* entry', () => {
    for (const ok of ['', '/', 'guide/start', '/guide/start/', 'theming', 'c/a', 'c/a/b'])
      expect(knownPage(app, false, ok), ok).toBe(true);
    for (const no of ['guide', 'theming/x', 'c', 'cx/a', 'nope'])
      expect(knownPage(app, false, no), no).toBe(false);
    expect(knownPage({ pages: [] }, true, 'x')).toBe(false);
    expect(knownPage({ pages: ['/*'] }, false, 'any/thing')).toBe(true);
  });

  it('with no pages key it is as before: only a primary app with a nav is checked against it', () => {
    expect(knownPage({ nav }, true, 'theming')).toBe(false);
    expect(knownPage({ nav }, true, 'guide/start')).toBe(true);
    expect(knownPage({ nav }, false, 'theming')).toBe(true);
    expect(knownPage({}, true, 'theming')).toBe(true);
  });
});
