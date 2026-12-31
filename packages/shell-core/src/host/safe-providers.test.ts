import { describe, expect, it } from 'vitest';
import { safeProviders } from './safe-providers.js';

const PAGE = 'https://h.test/memory/notes?tab=details';
const hrefOf = (id: string, back = 'https://h.test/') =>
  `https://auth.test/sign-in/social?provider=${id}&redirect=${encodeURIComponent(back)}`;

describe('safeProviders', () => {
  it('keeps the known rows in their order, each back to the open page', () => {
    const rows = ['google', 'github'].map((id) => ({ id, href: hrefOf(id) }));
    const links = safeProviders(rows, PAGE)!;
    expect(links.map((l) => l.id)).toEqual(['google', 'github']);
    for (const { id, href } of links) {
      const url = new URL(href);
      expect([url.origin, url.pathname]).toEqual(['https://auth.test', '/sign-in/social']);
      expect(url.searchParams.get('provider')).toBe(id);
      expect(url.searchParams.get('redirect')).toBe(PAGE);
    }
  });

  it('leaves a redirect on another origin as it is', () => {
    const href = hrefOf('github', 'https://evil.test/');
    expect(safeProviders([{ id: 'github', href }], PAGE)).toEqual([{ id: 'github', href }]);
  });

  it.each([
    ['an unknown id', { id: 'gitlab', href: hrefOf('gitlab') }],
    ['a script link', { id: 'github', href: 'javascript:alert(1)' }],
    ['an http link', { id: 'github', href: 'http://auth.test/sign-in/social' }],
    ['no link', { id: 'github' }],
    ['no object', null],
    ['a second row of the same id', { id: 'google', href: 'https://other.test/' }],
  ])('drops %s and keeps the good row', (_, bad) => {
    const good = { id: 'google', href: hrefOf('google', PAGE) };
    const links = safeProviders([good, bad], PAGE);
    expect(links?.map((l) => [l.id, new URL(l.href).origin])).toEqual([
      ['google', 'https://auth.test'],
    ]);
  });

  it.each([undefined, null, 'github', {}, [], [{ id: 'x' }]])('%j gives none', (value) => {
    expect(safeProviders(value, PAGE)).toBeUndefined();
  });
});
