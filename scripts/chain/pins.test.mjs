import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { bumpFolders, bumpManifest, isOlder, isVersion, waitForCli } from './pins.mjs';

const CLI = '@agentage/cli';
const KIT = '@agentage/extension';
const WANTED = { cli: '0.86.0', kit: '0.31.2' };
const manifest = (kit, cli, agentage = '^0.30') => ({
  version: '1.2.3',
  engines: { node: '>=22', agentage },
  dependencies: { [KIT]: kit, zod: '^4.2.0' },
  devDependencies: { [CLI]: cli },
});

describe('the versions', () => {
  it('takes only x.y.z, and compares by number', () => {
    expect(['0.85.3', '^0.85.3', '0.85', '1.0.0-rc.1', undefined].filter(isVersion)).toHaveLength(
      1
    );
    expect(isOlder('0.9.0', '0.10.0')).toBe(true);
    expect(isOlder('0.10.0', '0.10.0')).toBe(false);
    expect(isOlder('1.0.0', '0.10.0')).toBe(false);
  });

  it('waits until npm has the cli and the kit that it pins', async () => {
    const answers = [undefined, { [KIT]: '0.31.2' }, undefined, { [KIT]: '0.31.2' }, {}];
    const sleep = vi.fn();
    expect(await waitForCli('0.86.0', { view: () => answers.shift(), sleep })).toEqual(WANTED);
    expect(sleep).toHaveBeenCalledTimes(2);
    const never = { view: () => undefined, sleep, tries: 2 };
    await expect(waitForCli('0.86.0', never)).rejects.toThrow('not installable');
  });
});

describe('one manifest', () => {
  it('moves both pins and the engine, keeps the range mark and the package version', () => {
    const { next, exact } = bumpManifest(manifest('^0.30.18', '0.84.0'), WANTED);
    expect(next).toEqual(manifest('^0.31.2', '0.86.0', '^0.31'));
    expect(exact.dependencies[KIT]).toBe('0.31.2');
  });

  it('the template moves its kit range only for a new minor', () => {
    const floor = { kitFloor: true };
    for (const old of [manifest('^0.31.0', '^0.85.0', '^0.31'), manifest('^0.30.0', '^0.85.0')]) {
      const { next, exact } = bumpManifest(old, WANTED, floor);
      expect(next).toEqual(manifest('^0.31.0', '^0.86.0', '^0.31'));
      expect(exact.dependencies[KIT]).toBe('0.31.2');
    }
  });

  it('keeps an engine floor on a patch of the same minor', () => {
    const { next } = bumpManifest(manifest('^0.31.0', '^0.85.0', '^0.31.1'), WANTED);
    expect(next).toEqual(manifest('^0.31.2', '^0.86.0', '^0.31.1'));
  });

  it('is nothing for the same or a newer pin, so the chain stops', () => {
    expect(bumpManifest(manifest('^0.31.2', '^0.86.0', '^0.31'), WANTED)).toBeNull();
    expect(bumpManifest(manifest('^0.32.0', '^0.87.0', '^0.32'), WANTED)).toBeNull();
  });
});

describe('the folders', () => {
  const root = mkdtempSync(join(tmpdir(), 'chain-'));
  afterEach(() => rmSync(root, { recursive: true, force: true }));
  const folder = (dir, content) => {
    mkdirSync(join(root, dir), { recursive: true });
    writeFileSync(join(root, dir, 'package.json'), JSON.stringify(content));
  };
  const pkgOf = (dir) => JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
  const lockAs = (pick) => (dir) => {
    const packages = { [`node_modules/${CLI}`]: { version: pick(pkgOf(dir)) } };
    writeFileSync(join(dir, 'package-lock.json'), JSON.stringify({ packages }));
  };

  it('locks on exact pins first, and names only manifests and locks of moved folders', () => {
    folder('extensions/a', manifest('^0.30.18', '^0.84.0'));
    folder('extensions/b', manifest('^0.31.2', '^0.86.0', '^0.31'));
    const seen = [];
    const lock = lockAs(() => '0.86.0');
    const files = bumpFolders(root, 'extensions', WANTED, (dir) => {
      seen.push(pkgOf(dir).devDependencies[CLI]);
      lock(dir);
    });
    expect(files).toEqual(['extensions/a/package.json', 'extensions/a/package-lock.json']);
    expect(seen).toEqual(['0.86.0', '^0.86.0']);
  });

  it('the template pin touches only template/, so no kit package version can move', () => {
    folder('template', manifest('^0.30.0', '^0.85.0'));
    folder('packages/extension', manifest('^0.30.0', '^0.85.0'));
    const files = bumpFolders(
      root,
      'template',
      WANTED,
      lockAs(() => '0.86.0')
    );
    expect(files).toEqual(['template/package.json', 'template/package-lock.json']);
  });

  it('refuses a lock on another cli', () => {
    folder('template', manifest('^0.30.0', '^0.85.0'));
    expect(() =>
      bumpFolders(
        root,
        'template',
        WANTED,
        lockAs(() => '0.86.1')
      )
    ).toThrow('0.86.1');
  });
});

describe('the workflows', () => {
  const triggers = (file) => {
    const url = new URL(`../../.github/workflows/${file}`, import.meta.url);
    return /^on:\n((?: .*\n)+)/m.exec(readFileSync(url, 'utf8'))[1];
  };

  it('no push to master releases or starts the chain, so the chain cannot loop', () => {
    expect(triggers('release.yml')).toBe("  push:\n    tags: ['v*']\n  workflow_dispatch:\n");
    expect(triggers('chain.yml')).toMatch(/^ {2}workflow_dispatch:\n( {4}.*\n)+$/);
  });
});
