import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  isBreaking,
  leftOut,
  PACKAGES,
  releasePlan,
  releaseTitle,
  tagOf,
  untagged,
} from './plan.mjs';
import { main } from './prepare.mjs';
import { writeRelease } from './write.mjs';

const REPO = join(import.meta.dirname, '../..');
const KIT = '@agentage/extension';
const CHECKS = 'packages/apphost/fixtures/check';
const CORE = `${CHECKS}/core/installation.json`;
const COPIED = [
  ...['package-lock.json', 'docs/installation.md', CORE, `${CHECKS}/old-form`],
  ...['packages/widget/src/host/version.ts', 'template/package.json'],
  ...PACKAGES.map(({ id }) => `packages/${id}/package.json`),
];
let root;
const git = (...args) => {
  const who = ['-c', 'user.name=t', '-c', 'user.email=t@example.org', '-c', 'commit.gpgsign=false'];
  return execFileSync('git', ['-C', root, ...who, ...args], { encoding: 'utf8' });
};
const read = (file) => readFileSync(join(root, file), 'utf8');
const manifest = (id) => JSON.parse(read(`packages/${id}/package.json`));
const put = (file, text) => {
  mkdirSync(dirname(join(root, file)), { recursive: true });
  writeFileSync(join(root, file), text);
};
const commit = (subject, ...files) => {
  for (const file of files) put(file, `${subject}\n`);
  git('add', '--all');
  git('commit', '-qm', subject);
};
const setVersion = (id, version) =>
  put(
    `packages/${id}/package.json`,
    read(`packages/${id}/package.json`).replace(/"version": "[^"]+"/, `"version": "${version}"`)
  );
const tagAll = () => {
  for (const { id } of PACKAGES) git('tag', '-f', tagOf(id, manifest(id).version));
};
const planned = () => releasePlan(root, git).map(({ id, to }) => `${id} ${to}`);

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'kit-release-'));
  for (const file of COPIED) cpSync(join(REPO, file), join(root, file), { recursive: true });
  for (const { id } of PACKAGES) setVersion(id, '1.2.9');
  const named = /("program": \{ "version": |VERSION = )(["'])[^"']+/;
  const versioned = COPIED.filter((file) => /\.(json|md|ts)$/.test(file));
  for (const file of versioned) put(file, read(file).replace(named, '$1$21.2.9'));
  git('init', '-q');
  commit('chore: start');
  tagAll();
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('the packages of a release', () => {
  it('stops the chain: a template or cli pin releases nothing', () => {
    const pinned = ['template/package.json', 'template/package-lock.json'];
    commit('chore(template): pin cli 0.85.5', ...pinned);
    commit('feat(template): a new page', 'template/src/page.ts');
    commit('chore(template): pin cli 0.86.0', 'packages/extension/src/pin.ts');
    expect(planned()).toEqual([]);
  });

  it('takes no docs, test or CI change', () => {
    commit('docs: words', 'packages/extension/README.md');
    commit('fix(extension): a test', 'packages/extension/src/a.test.ts');
    commit('fix(apphost): the image check', 'packages/apphost/scripts/image-smoke.mjs');
    commit('ci(release): a job', '.github/workflows/release.yml');
    expect(planned()).toEqual([]);
  });

  it('takes a shipped file under a docs, test or ci title', () => {
    commit(
      'test(extension): cover',
      'packages/extension/src/a.test.ts',
      'packages/extension/src/a.ts'
    );
    commit('docs(data): words', 'packages/data/src/doc.ts');
    commit('ci(apphost): the image', 'packages/apphost/Dockerfile');
    expect(planned()).toEqual(['extension 1.2.10', 'apphost 1.2.10', 'data 1.2.10']);
  });

  it('names a chore that changed shipped code, and releases nothing for it', () => {
    commit('chore: a model label', 'packages/extension/src/a.ts');
    commit('chore(template): pin cli 0.86.0', 'template/package.json');
    commit('chore(deps): bump', 'packages/widget/src/a.ts');
    expect(planned()).toEqual(['widget 1.2.10']);
    expect(leftOut(root, git)).toEqual(['extension: "chore: a model label"']);
  });

  it('goes by path, not by scope, and a feat is a patch', () => {
    commit('feat(apphost): both', 'packages/extension/src/a.ts', 'packages/apphost/src/a.ts');
    expect(planned()).toEqual(['extension 1.2.10', 'apphost 1.2.10']);
  });

  it('releases the package that carries the changed code', () => {
    commit('fix(shell): core', 'packages/shell-core/src/a.ts');
    expect(planned()).toEqual(['shell-dashboard 1.2.10', 'shell-docs 1.2.10', 'apphost 1.2.10']);
    commit('fix(app): a hook', 'packages/app/src/a.ts');
    expect(planned()).toHaveLength(4);
    commit('fix(logs): a kind', 'packages/logs/src/a.ts');
    expect(releasePlan(root, git)[0].commits).toHaveLength(2);
  });

  it('refuses a prerelease version', () => {
    setVersion('widget', '1.2.9-beta.1');
    tagAll();
    commit('fix(widget): one', 'packages/widget/src/a.ts');
    expect(planned).toThrow('1.2.9-beta.1 is not x.y.z');
  });

  it('counts from the tag of each package, and waits for a missing tag', () => {
    commit('fix(apphost): one', 'packages/apphost/src/a.ts');
    setVersion('apphost', '1.2.10');
    commit('chore(release): apphost 1.2.10');
    expect(untagged(root, git)).toEqual(['@agentage/apphost@1.2.10']);
    tagAll();
    expect([untagged(root, git), planned()]).toEqual([[], []]);
  });

  it('sees a breaking commit in the title or the body', () => {
    commit('feat(shell)!: less', 'packages/shell-docs/src/a.ts');
    expect(releasePlan(root, git)[0].commits.some(isBreaking)).toBe(true);
    expect(isBreaking({ subject: 'fix: a', body: 'x\nBREAKING CHANGE: y' })).toBe(true);
    expect(isBreaking({ subject: 'fix: a!', body: '' })).toBe(false);
  });
});

describe('the guards before a PR opens', () => {
  const open = vi.fn();
  const from = Date.now();
  let now = from;
  const start = (bump, ...titles) => run({ bump }, ...titles);
  const run = (values, ...titles) => {
    const pr = { html_url: 'the PR', created_at: new Date(from).toISOString() };
    const gh = () => JSON.stringify(titles.map((title) => ({ title, ...pr })));
    return main(values, { root, git, gh, open, now });
  };
  afterEach(() => vi.unstubAllEnvs());

  it('stops on an open release PR, an untagged version and a breaking commit, else opens', () => {
    vi.stubEnv('GITHUB_STEP_SUMMARY', '');
    commit('feat(widget)!: less', 'packages/widget/src/a.ts');
    expect(start('patch', 'fix: a', 'chore(release): widget 1.2.10')).toContain('the PR is open');
    expect(() => start('auto')).toThrow('is breaking');
    git('tag', '-d', 'v1.2.9');
    expect(start('patch')).toContain('no tag yet: v1.2.9');
    expect(open).not.toHaveBeenCalled();
    git('tag', 'v1.2.9');
    start('patch', 'fix: a');
    expect(open.mock.calls[0][1]).toBe('chore(release): widget 1.2.10');
  });

  it('is red after 24 hours with an open release PR or an untagged version', () => {
    vi.stubEnv('GITHUB_STEP_SUMMARY', '');
    git('tag', '-d', '@agentage/data@1.2.9');
    now = from + 23 * 3_600_000;
    expect(start('auto', 'chore(release): data 1.2.9')).toContain('the PR is open');
    expect(start('auto')).toContain('no tag yet: @agentage/data@1.2.9');
    now = from + 25 * 3_600_000;
    expect(() => start('auto', 'chore(release): data 1.2.9')).toThrow('24 hours: the PR is open');
    expect(() => start('auto')).toThrow('24 hours: no tag yet: @agentage/data@1.2.9');
    expect(run({ bump: 'auto', 'dry-run': true })).toContain('No release: no tag yet');
  });
});

describe('the title', () => {
  const item = (label, to) => ({ label, to });
  const three = [item('extension', '0.30.21'), item('shell', '0.7.10'), item('apphost', '0.14.19')];

  it('has the form of the hand PRs, and a short form over 72 characters', () => {
    expect(releaseTitle(three)).toBe(
      'chore(release): extension 0.30.21, shell 0.7.10, apphost 0.14.19'
    );
    expect(releaseTitle([...three, item('widget', '0.7.3')])).toBe(
      'chore(release): extension 0.30.21, shell 0.7.10 and 2 more'
    );
  });
});

describe('the files of a release', () => {
  it('name the new versions', () => {
    put('packages/shell-dashboard/CHANGELOG.md', '# Changes\n\nIntro.\n\n## 1.2.9\n\n- Old.\n');
    commit('feat(shell): ctx.tab in a tab (#12)', 'packages/shell-core/src/a.ts');
    commit('refactor(widget): a name', 'packages/widget/src/a.ts');
    commit('fix(extension): a limit', 'packages/extension/src/a.ts');
    writeRelease(root, releasePlan(root, git));

    expect(manifest('apphost')).toMatchObject({
      version: '1.2.10',
      dependencies: { '@agentage/shell-dashboard': '1.2.10', '@agentage/shell-docs': '1.2.10' },
      peerDependencies: { [KIT]: '~1.2.10' },
      devDependencies: { [KIT]: '~1.2.10' },
    });
    const { packages } = JSON.parse(read('package-lock.json'));
    expect(packages['packages/extension'].version).toBe('1.2.10');
    expect(packages['packages/apphost'].peerDependencies[KIT]).toBe('~1.2.10');
    expect(read(CORE)).toContain('"program": { "version": "1.2.10" }');
    expect(read('docs/installation.md')).toContain('"program": { "version": "1.2.10" }');
    expect(read('packages/widget/src/host/version.ts')).toContain("'1.2.10'");
    expect(read('packages/shell-dashboard/CHANGELOG.md')).toBe(
      '# Changes\n\nIntro.\n\n## 1.2.10\n\n- ctx.tab in a tab.\n\n## 1.2.9\n\n- Old.\n'
    );
    expect(read('packages/widget/CHANGELOG.md')).toContain('- Internal changes only.');
    expect(read('packages/extension/CHANGELOG.md')).toContain('- A limit.');
  });
});
