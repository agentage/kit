import { describe, expect, it } from 'vitest';
import { activeTab } from './tabs.js';

const TABS = [
  { title: 'Guides', path: '' },
  { title: 'API', path: 'api' },
  { title: 'Kit', path: 'api/kit' },
];

describe('activeTab', () => {
  it('is the longest tab path that is the page or a folder above it', () => {
    expect(activeTab(TABS, 'api/kit/0')).toBe('api/kit');
    expect(activeTab(TABS, 'api/docs')).toBe('api');
    expect(activeTab(TABS, 'api')).toBe('api');
  });

  it('falls back to the empty path for any other page, and ignores slashes', () => {
    expect(activeTab(TABS, 'guides/start')).toBe('');
    expect(activeTab(TABS, '')).toBe('');
    expect(activeTab(TABS, '/api/')).toBe('api');
  });
});
