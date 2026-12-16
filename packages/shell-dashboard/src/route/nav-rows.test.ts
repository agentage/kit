import type { ReactElement } from 'react';
import { describe, expect, it } from 'vitest';
import { DEMO_PREINSTALLED } from '../demo/demo-data.js';
import { appRows, navRowsOf } from './nav-rows.js';

const here = { id: '', page: '', pages: [] };

describe('navRowsOf', () => {
  it('carries pinned and the settings page of agentage.app into the rows', () => {
    const rows = navRowsOf(appRows(DEMO_PREINSTALLED), here);
    expect(rows.map((r) => [r.id, !!r.pinned])).toEqual([
      ['inbox', true],
      ['factory', true],
      ['market', true],
      ['account', false],
    ]);
    expect(rows.find((r) => r.id === 'account')?.settings).toEqual({
      title: 'Account',
      href: '/account',
    });
  });

  it('a settings path is a page under the app id', () => {
    const doc = {
      host: 'x',
      extensions: [
        {
          id: 'logs',
          version: '1.0.0',
          app: { title: 'Logs', entry: 'x', settings: { title: 'Log level', path: 'settings' } },
        },
      ],
    };
    expect(navRowsOf(appRows(doc), here)[0]?.settings).toEqual({
      title: 'Log level',
      href: '/logs/settings',
    });
  });

  const docWith = (nav: unknown[]) => ({
    host: 'x',
    extensions: [{ id: 'docs', version: '1.0.0', app: { title: 'Docs', entry: 'x', nav } }],
  });
  const NAV = [
    { title: 'Overview', path: '' },
    {
      title: 'Guides',
      items: [
        { title: 'Start', path: 'guide/start' },
        { title: 'Deploy', path: 'guide/deploy' },
      ],
    },
    { title: 'API', path: 'api' },
    { title: 'Guides', items: [{ title: 'More', path: 'more' }] },
  ];

  it('a nav with groups keeps the order and the group of each item; a group row has no page', () => {
    const doc = docWith(NAV) as never;
    const items = navRowsOf(appRows(doc), { id: 'docs', page: 'guide/deploy', pages: [] })[0]
      ?.items;
    expect(items?.map((i) => [i.title, i.group?.map((g) => g.title)])).toEqual([
      ['Overview', undefined],
      ['Guides', ['Start', 'Deploy']],
      ['API', undefined],
      ['Guides', ['More']],
    ]);
    expect(items?.[1]).toMatchObject({ href: '', current: false });
    expect(items?.[1]?.group?.map((g) => g.href)).toEqual([
      '/docs/guide/start',
      '/docs/guide/deploy',
    ]);
  });

  it('marks the open page inside a group, and only that one', () => {
    const doc = docWith(NAV) as never;
    const at = (page: string) =>
      navRowsOf(appRows(doc), { id: 'docs', page, pages: [] })[0]
        ?.items?.flatMap((i) => i.group ?? [i])
        .filter((i) => i.current)
        .map((i) => i.title);
    expect(at('guide/deploy')).toEqual(['Deploy']);
    expect(at('')).toEqual(['Overview']);
    expect(at('more')).toEqual(['More']);
    expect(
      navRowsOf(appRows(doc), { id: 'other', page: 'api', pages: [] })[0]?.items?.[2]?.current
    ).toBe(false);
  });
});

describe('navRowsOf icon', () => {
  const doc = {
    host: 'x',
    extensions: [
      { id: 'a', version: '1.0.0', color: 'blue', app: { title: 'A', icon: 'store', entry: 'x' } },
      { id: 'b', version: '1.0.0', app: { title: 'B', entry: 'x' } },
    ],
  };

  it('gives the app row icon the extension colour at the medium size', () => {
    const icons = navRowsOf(appRows(doc), here).map((r) => (r.icon as ReactElement).props);
    expect(icons[0]).toMatchObject({ name: 'store', color: 'blue', size: 'md' });
    expect(icons[1]).toMatchObject({ color: undefined, size: 'md' });
  });
});
