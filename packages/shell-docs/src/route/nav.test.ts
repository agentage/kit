import { describe, expect, it } from 'vitest';
import { activeItem, filterNav, hasItem, hrefOf, isOpen } from './nav.js';

const GROUPS = [
  {
    title: 'Guides',
    items: [
      { title: 'Overview', path: '' },
      { title: 'Getting started', path: 'guide/start' },
    ],
  },
  {
    title: 'API',
    items: [
      { title: 'Kit routes', path: 'api/kit' },
      { title: 'Kit routes, one', path: 'api/kit/0' },
    ],
  },
];

describe('nav helpers', () => {
  it('hrefOf joins the app id and the relative path', () => {
    expect(hrefOf('docs', '')).toBe('/docs');
    expect(hrefOf('docs', '/guide/start/')).toBe('/docs/guide/start');
    // The primary row navigates bare (D5): the shell app passes '' as the id, '/' on its home.
    expect(hrefOf('', 'guide/start')).toBe('/guide/start');
    expect(hrefOf('', '')).toBe('/');
  });

  it('activeItem is the longest owning path; the empty path only matches the root', () => {
    expect(activeItem(GROUPS, 'api/kit/0')).toBe('api/kit/0');
    expect(activeItem(GROUPS, 'api/kit/9')).toBe('api/kit');
    expect(activeItem(GROUPS, '')).toBe('');
    expect(activeItem(GROUPS, 'other')).toBeNull();
  });

  it('filterNav matches titles in any case and drops empty groups', () => {
    expect(filterNav(GROUPS, 'GETTING').map((g) => g.title)).toEqual(['Guides']);
    expect(filterNav(GROUPS, 'kit')[0]?.items).toHaveLength(2);
    expect(filterNav(GROUPS, 'nothing')).toEqual([]);
    expect(filterNav(GROUPS, '  ')).toBe(GROUPS);
  });

  it('hasItem finds the group of a path', () => {
    expect(hasItem(GROUPS[1]!, 'api/kit')).toBe(true);
    expect(hasItem(GROUPS[0]!, 'api/kit')).toBe(false);
    expect(hasItem(GROUPS[0]!, null)).toBe(false);
  });

  it('activeItem matches a prefix only at a / boundary', () => {
    expect(activeItem(GROUPS, 'api/kit/0/deep')).toBe('api/kit/0');
    expect(activeItem(GROUPS, 'api/kitten')).toBeNull();
    expect(activeItem(GROUPS, 'guide/start/')).toBe('guide/start');
  });

  it('isOpen keeps the group of the active item open over a stored close', () => {
    expect(isOpen(GROUPS[1]!, 'api/kit', { API: false }, false)).toBe(true);
    expect(isOpen(GROUPS[0]!, 'api/kit', {}, false)).toBe(false);
    expect(isOpen(GROUPS[0]!, 'api/kit', { Guides: true }, false)).toBe(true);
    expect(isOpen(GROUPS[0]!, null, {}, true)).toBe(true);
  });
});
