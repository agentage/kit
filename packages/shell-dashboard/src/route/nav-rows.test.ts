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
});
