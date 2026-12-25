import { chmod, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { validateManifest } from '../../manifest/read-manifest.js';
import { API_MANIFEST, json, tempPackage } from '../../test-support/packages.js';
import { ENV, fakeDocker, PROBE, probeDir } from '../../test-support/up-fixtures.js';
import { secretEnvName, withStoreUrl, writeUpSecrets } from './secrets.js';
import { up } from './up.js';

const PKG = validateManifest({
  ...API_MANIFEST,
  agentage: { ...API_MANIFEST.agentage, secrets: ['github-read', 'smtp-pass'] },
});

describe('up secrets', () => {
  it('names the env variable after the secret', () => {
    expect(secretEnvName('github-read')).toBe('AGENTAGE_SECRET_GITHUB_READ');
  });

  it('writes each value to a 0644 file in a 0700 folder, the env over secrets.json', async () => {
    const files = { '.agentage/secrets.json': json({ 'github-read': 'file', 'smtp-pass': 'pw' }) };
    const dir = await tempPackage(files);
    const out = await writeUpSecrets(dir, PKG, { AGENTAGE_SECRET_GITHUB_READ: 'env' });
    const folder = join(dir, '.agentage/secrets');
    expect(out).toEqual({
      'github-read': `${folder}/github-read`,
      'smtp-pass': `${folder}/smtp-pass`,
    });
    expect(await readFile(`${folder}/github-read`, 'utf8')).toBe('env');
    expect(await readFile(`${folder}/smtp-pass`, 'utf8')).toBe('pw');
    expect((await stat(folder)).mode & 0o777).toBe(0o700);
    expect((await stat(`${folder}/smtp-pass`)).mode & 0o777).toBe(0o644);
    await chmod(`${folder}/smtp-pass`, 0o600);
    await writeUpSecrets(dir, PKG, { AGENTAGE_SECRET_GITHUB_READ: 'env' });
    expect((await stat(`${folder}/smtp-pass`)).mode & 0o777).toBe(0o644);
  });

  it('writes no file for an optional secret with no value', async () => {
    const dir = await tempPackage({});
    const pkg = { ...PKG, agentageOptionalSecrets: ['github-read', 'smtp-pass'] };
    const out = await writeUpSecrets(dir, pkg, { AGENTAGE_SECRET_SMTP_PASS: 'pw' });
    expect(Object.keys(out ?? {})).toEqual(['smtp-pass']);
  });

  it('refuses a missing value by name and a broken secrets.json without quoting it', async () => {
    const dir = await tempPackage({ '.agentage/secrets.json': json({ 'smtp-pass': 'pw' }) });
    await expect(writeUpSecrets(dir, PKG, {})).rejects.toThrow(
      'up stopped: secret github-read has no value: set AGENTAGE_SECRET_GITHUB_READ or "github-read" in .agentage/secrets.json'
    );
    await writeFile(join(dir, '.agentage/secrets.json'), '{"smtp-pass": hunter2}');
    const broken = writeUpSecrets(dir, PKG, {});
    await expect(broken).rejects.toThrow(
      /^up stopped: \.agentage\/secrets\.json is not valid JSON$/
    );
    await rm(join(dir, '.agentage/secrets.json'));
    await mkdir(join(dir, '.agentage/secrets.json'));
    await expect(writeUpSecrets(dir, PKG, {})).rejects.toThrow(
      /^up stopped: \.agentage\/secrets\.json cannot be read$/
    );
    expect(await writeUpSecrets(dir, validateManifest(API_MANIFEST), {})).toBeUndefined();
  });

  it('writes a scoped secret too: the parts choose its mount, not its value', async () => {
    const dir = await tempPackage({});
    const secrets = ['github-read', { name: 'smtp-pass', parts: ['api'] }];
    const pkg = validateManifest({
      ...API_MANIFEST,
      agentage: { ...API_MANIFEST.agentage, secrets },
    });
    const env = { AGENTAGE_SECRET_GITHUB_READ: 'a', AGENTAGE_SECRET_SMTP_PASS: 'b' };
    expect(Object.keys((await writeUpSecrets(dir, pkg, env)) ?? {})).toEqual([
      'github-read',
      'smtp-pass',
    ]);
  });

  it('stops up before any docker call when a declared secret has no value', async () => {
    const dir = await probeDir({
      ...PROBE,
      agentage: { ...PROBE.agentage, secrets: ['github-read'] },
    });
    const docker = fakeDocker();
    await expect(up({ dir, env: ENV }, { run: docker.run })).rejects.toThrow(
      'up stopped: secret github-read has no value'
    );
    expect(docker.calls).toEqual([]);
  });

  it('adds the clickhouse store URL as the store-url file, keeps the declared ones, and adds nothing else', async () => {
    const dir = await tempPackage({});
    const ch = validateManifest({
      ...API_MANIFEST,
      agentage: { id: 'probe', parts: { api: true, store: 'clickhouse' } },
    });
    const out = await withStoreUrl(dir, ch, { a: '/a' });
    const path = join(dir, '.agentage/secrets/store-url');
    expect(out).toEqual({ a: '/a', 'store-url': path });
    expect(await readFile(path, 'utf8')).toBe('http://probe:agentage-local@store:8123/probe');
    expect(await withStoreUrl(dir, PKG, undefined)).toBeUndefined();
  });

  it('refuses a declared secret named store-url beside a clickhouse store', async () => {
    const dir = await tempPackage({});
    const ch = validateManifest({
      ...API_MANIFEST,
      agentage: { id: 'probe', parts: { api: true, store: 'clickhouse' } },
    });
    await expect(withStoreUrl(dir, ch, { 'store-url': '/mine' })).rejects.toThrow(
      'up stopped: the declared secret store-url would be replaced by the clickhouse store URL: rename it'
    );
  });
});
