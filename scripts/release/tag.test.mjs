import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PACKAGES, tagOf } from './plan.mjs';
import { main as prepare } from './prepare.mjs';
import { main } from './tag.mjs';

let root;
const gh = vi.fn(() => '[]');
const git = (...args) => {
  const who = ['-c', 'user.name=t', '-c', 'user.email=t@example.org', '-c', 'commit.gpgsign=false'];
  const stdio = ['ignore', 'pipe', 'ignore'];
  return execFileSync('git', ['-C', root, ...who, ...args], { encoding: 'utf8', stdio });
};
const release = (title, versions) => {
  for (const [id, version] of Object.entries(versions)) {
    mkdirSync(join(root, 'packages', id), { recursive: true });
    writeFileSync(join(root, 'packages', id, 'package.json'), `{ "version": "${version}" }\n`);
  }
  git('add', '--all');
  git('commit', '-qm', title);
};
const start = () => main({ git, gh });
const tagsHere = () => git('tag', '--points-at', 'HEAD').trim();
const publish = (versions) => {
  for (const [id, version] of Object.entries(versions)) git('tag', '-f', tagOf(id, version));
};

beforeEach(() => {
  vi.stubEnv('GITHUB_STEP_SUMMARY', '');
  gh.mockClear();
  root = mkdtempSync(join(tmpdir(), 'kit-tag-'));
  git('init', '-q');
  // Its own remote: a pushed tag shows in the repo.
  git('remote', 'add', 'origin', root);
  const old = Object.fromEntries(PACKAGES.map(({ id }) => [id, '1.0.0']));
  release('chore: start', old);
  publish(old);
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

describe('a merged release commit', () => {
  it('gets the tag of the kit', () => {
    release('chore(release): extension 1.0.1, shell 1.0.1 (#7)', {
      extension: '1.0.1',
      'shell-dashboard': '1.0.1',
    });
    expect(start()).toBe('Pushed v1.0.1');
    expect(tagsHere()).toBe('v1.0.1');
    expect(gh).not.toHaveBeenCalled();
  });

  it('is dispatched, as by hand, with no new kit', () => {
    const versions = { 'shell-docs': '1.0.1', apphost: '1.0.1' };
    release('chore(release): shell-docs 1.0.1, apphost 1.0.1', versions);
    start();
    expect(gh.mock.calls).toEqual([
      [['workflow', 'run', 'release.yml', '-R', 'agentage/kit', '--ref', 'master']],
    ]);
    expect(tagsHere()).toBe('');
  });

  it('takes the short title and the full name of the shell', () => {
    const versions = { extension: '1.0.1', 'shell-dashboard': '1.0.1', apphost: '1.0.1' };
    release('chore(release): extension 1.0.1, shell-dashboard 1.0.1 and 1 more (#8)', versions);
    expect(start()).toBe('Pushed v1.0.1');
  });

  it.each([
    'chore(release): extension 1.0.2',
    'chore(release): extension 1.0.1, apphost 1.0.1',
    'chore(release): extension 1.0.1 and 1 more',
    'chore(release): the kit',
  ])('is refused when the title is wrong: %s', (title) => {
    release(title, { extension: '1.0.1' });
    expect(start).toThrow('extension 1.0.1');
    expect(tagsHere()).toBe('');
  });

  it('counts a package that is new in the commit', () => {
    git('rm', '-q', '--cached', 'packages/data/package.json');
    git('commit', '-qm', 'chore: no data');
    release('chore(release): data 1.0.1', { data: '1.0.1' });
    expect(start()).toContain('@agentage/data@1.0.1');
  });

  it('never moves a tag', () => {
    git('tag', 'v1.0.1');
    const old = git('rev-parse', 'v1.0.1');
    release('chore(release): extension 1.0.1, apphost 1.0.1', {
      extension: '1.0.1',
      apphost: '1.0.1',
    });
    expect(start()).toContain('exists already');
    expect(git('rev-parse', 'v1.0.1')).toBe(old);
  });

  it('starts no second release: not from another run, not from Prepare Release', () => {
    const versions = { extension: '1.0.1', apphost: '1.0.1' };
    release('chore(release): extension 1.0.1, apphost 1.0.1', versions);
    const open = vi.fn();
    const next = () => prepare({ bump: 'auto' }, { root, git, gh, open });
    start();
    expect(next()).toContain('no tag yet: @agentage/apphost@1.0.1');
    publish(versions);
    expect(start()).toContain('Every tag exists already');
    expect(next()).toBe('No release: no published file changed');
    release('chore(template): pin cli 9.9.9', { '../template': '9.9.9' });
    expect([start(), next()]).toEqual([
      'No release commit: chore(template): pin cli 9.9.9',
      'No release: no published file changed',
    ]);
    expect(open).not.toHaveBeenCalled();
  });
});
