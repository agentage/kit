import { describe, expect, it } from 'vitest';
import { DEFAULT_SITE, siteOf } from './site.js';

describe('siteOf', () => {
  it('keeps an https origin and drops a path', () => {
    expect(siteOf({ site: 'https://example.test/docs' })).toBe('https://example.test');
  });

  it('takes http on loopback only', () => {
    expect(siteOf({ site: 'http://localhost:4000' })).toBe('http://localhost:4000');
    expect(siteOf({ site: 'http://example.test' })).toBe(DEFAULT_SITE);
  });

  it('falls back on a missing, bad or credentialed value', () => {
    expect(siteOf(null)).toBe(DEFAULT_SITE);
    expect(siteOf({ site: 'javascript:alert(1)' })).toBe(DEFAULT_SITE);
    expect(siteOf({ site: 'https://u:p@example.test' })).toBe(DEFAULT_SITE);
  });
});
