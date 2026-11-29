import { describe, expect, it } from 'vitest';
import { CloudInstallationSchema } from './cloud-installation.js';

const ROW = { id: 'a', version: '1.0.0', settings: { market: '{core}/api' } };
const BASE = { host: 'h', program: { version: '1.0.0' }, extensions: [ROW] };

describe('the installation core key', () => {
  it('is optional: rows with and without it pass', () => {
    expect(CloudInstallationSchema.safeParse(BASE).success).toBe(true);
    expect(CloudInstallationSchema.safeParse({ ...BASE, core: 'https://core.b.io' }).success).toBe(
      true
    );
  });

  it('keeps a {core} setting value as written', () => {
    expect(CloudInstallationSchema.parse(BASE).extensions[0]?.settings).toEqual({
      market: '{core}/api',
    });
  });
});
