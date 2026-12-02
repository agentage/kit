import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { HOSTED_MANIFEST, hostedPackage } from '../../extension/src/test-support/hosted-fixture.js';
import { removeTempPackages } from '../../extension/src/test-support/packages.js';
import { readInstalledExtensions, readSecrets, readSettings } from './index.js';

afterEach(removeTempPackages);

const configDir = async (files: Record<string, unknown>) => {
  const dir = await mkdtemp(join(tmpdir(), 'agentage-read-config-'));
  await mkdir(dir, { recursive: true });
  for (const [name, value] of Object.entries(files))
    await writeFile(join(dir, name), JSON.stringify(value));
  return dir;
};

describe('the read-only config readers', () => {
  it('read the settings and secrets rows by owner, shared included, and none when absent', async () => {
    const dir = await configDir({
      'settings.json': { hosted: { a: 1 }, shared: { userNickName: '' } },
      'secrets.json': { shared: { 'github-token': 't' } },
    });
    expect(await readSettings(dir)).toEqual({ hosted: { a: 1 }, shared: { userNickName: '' } });
    expect(await readSecrets(dir)).toEqual({ shared: { 'github-token': 't' } });
    const empty = await configDir({});
    expect(await readSettings(empty)).toEqual({});
    expect(await readSecrets(empty)).toEqual({});
  });

  it('refuse a file that is not rows by id, by name', async () => {
    const dir = await configDir({ 'settings.json': [1] });
    await expect(readSettings(dir)).rejects.toMatchObject({ code: 'SETTINGS_UNREADABLE' });
  });

  it('lists installed extensions with manifest and folder; a row with no folder is left out', async () => {
    const pkg = await hostedPackage(HOSTED_MANIFEST);
    const dir = await configDir({
      'installation.json': {
        host: 'local',
        extensions: [
          { id: 'hosted', source: pkg, enabled: false },
          { id: 'versioned', version: '1.0.0' },
          { id: 'gone', source: join(pkg, 'missing') },
        ],
      },
    });
    const found = await readInstalledExtensions(dir);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ id: 'hosted', dir: pkg, enabled: false });
    expect(found[0]?.manifest.agentage.id).toBe('hosted');
    const mapped = await readInstalledExtensions(dir, (row) =>
      row.id === 'versioned' ? pkg : row.source
    );
    expect(mapped.map((e) => e.id)).toEqual(['hosted', 'versioned']);
    expect(mapped[1]?.version).toBe('1.0.0');
    expect(await readInstalledExtensions(await configDir({}))).toEqual([]);
  });
});
