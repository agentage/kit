import { describe, expect, it } from 'vitest';
import { declaredPages, isDeclaredPage } from './app-pages.js';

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
