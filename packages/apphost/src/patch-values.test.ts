import { afterEach, describe, expect, it } from 'vitest';
import { HOSTED_MANIFEST, hostedPackage } from '../../extension/src/test-support/hosted-fixture.js';
import { removeTempPackages } from '../../extension/src/test-support/packages.js';
import { checkedSettings } from './patch-values.js';

const withSecrets = (secrets?: unknown[]) => {
  const agentage: Record<string, unknown> = { ...HOSTED_MANIFEST.agentage, secrets };
  if (!secrets) delete agentage['secrets'];
  return { ...HOSTED_MANIFEST, agentage };
};

afterEach(removeTempPackages);

describe('checkedSettings', () => {
  it('knows a secret declared in the object form { name, parts }', async () => {
    const dir = await hostedPackage(withSecrets([{ name: 'db-url', parts: ['api'] }]));
    await expect(checkedSettings(dir, { secrets: { 'db-url': 'x' } }, 'hosted')).resolves.toEqual(
      {}
    );
    await expect(checkedSettings(dir, { secrets: { 'api-token': 'x' } }, 'hosted')).rejects.toThrow(
      'hosted declares no secret api-token'
    );
  });

  it('a package that declares no secrets refuses every secret', async () => {
    const dir = await hostedPackage(withSecrets());
    await expect(checkedSettings(dir, { secrets: { any: 'x' } }, 'hosted')).rejects.toMatchObject({
      status: 400,
      message: 'hosted declares no secret any',
    });
    await expect(
      checkedSettings(dir, { settings: { 'echo.prefix': 'a' } }, 'hosted')
    ).resolves.toEqual({ 'echo.prefix': 'a' });
  });

  it('refuses a non-finite number, an unsafe integer and an enum miss with a clear message', async () => {
    const typed = {
      ...HOSTED_MANIFEST,
      agentage: {
        ...HOSTED_MANIFEST.agentage,
        settings: {
          f: { type: 'number', default: 1 },
          n: { type: 'integer', default: 1 },
          m: { type: 'string', enum: ['a', 'b'], default: 'a' },
        },
      },
    };
    const dir = await hostedPackage(typed);
    const check = (settings: Record<string, unknown>) =>
      checkedSettings(dir, { settings }, 'hosted');
    await expect(check({ f: '1e309' })).rejects.toThrow('setting f: "1e309" is not a valid number');
    await expect(check({ n: '99999999999999999999' })).rejects.toThrow('is not a valid integer');
    await expect(check({ m: 'c' })).rejects.toThrow('setting m: "c" is not one of a, b');
    await expect(check({ f: '1e3', n: '7' })).resolves.toEqual({ f: 1000, n: 7 });
  });
});
