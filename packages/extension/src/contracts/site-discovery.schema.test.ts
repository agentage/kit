import { describe, expect, it } from 'vitest';
import { SiteDiscoverySchema } from './site-discovery.schema.js';

const DOC = {
  issuer: 'https://auth.example.test',
  platform: 'https://core.example.test',
  markets: ['https://core.example.test'],
  cloud: 'https://core.example.test',
};

describe('the discovery document of a site', () => {
  it('takes the served document as it is, also with unset values', () => {
    expect(SiteDiscoverySchema.parse(DOC)).toEqual(DOC);
    const unset = { issuer: '', platform: '', markets: [''], cloud: '' };
    expect(SiteDiscoverySchema.parse(unset)).toEqual(unset);
    expect(SiteDiscoverySchema.parse({})).toEqual({});
  });

  it('leaves out a key it does not know', () => {
    expect(SiteDiscoverySchema.parse({ ...DOC, telemetry: 'https://x.test' })).toEqual(DOC);
  });

  it.each([null, [], 'x', { platform: 1 }, { markets: 'https://x.test' }])('refuses %j', (doc) => {
    expect(SiteDiscoverySchema.safeParse(doc).success).toBe(false);
  });
});
