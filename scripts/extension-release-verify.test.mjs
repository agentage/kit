import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';

const hasJq = spawnSync('jq', ['--version']).status === 0;
const workflow = readFileSync(
  new URL('../.github/workflows/_extension-release.yml', import.meta.url),
  'utf8'
);
// The `run: |` script of a named step without its YAML indent, as the runner gets it.
const scriptOf = (name) => {
  const step = workflow.split(`- name: ${name}`)[1] ?? '';
  const body = (step.split('run: |\n')[1] ?? '').split(/\n+ {6}[-#] ?/)[0];
  return body.replace(/^ {10}/gm, '');
};
const INSTALL = scriptOf('Install each extension');
const VERIFY = scriptOf('Verify the extensions that this run releases');
const RELEASE = scriptOf('Release the changed extensions');

// As the real cli: it takes every extensions/<name>/package.json, and a release writes to its folder.
const CLI = `#!/bin/bash
self=$(cd "$(dirname "$0")/../.." && basename "$PWD"); seen=$(echo extensions/*/package.json)
echo "$self $(jq -r .version "$(dirname "$0")/../@agentage/cli/package.json") $seen $*" >> log
[ -e extensions/b/shared.txt ] || echo "b/shared.txt is gone" >> log
case "$*" in
  *--dry-run*) cat "plan-$self" ;;
  *) [ -z "$(git status --porcelain)" ] || { echo "$self: dirty" >> log; exit 1; }
     echo '{}' > "extensions/$self/package.json"; echo x > "extensions/$self/new.json"
     [ ! -e "fail-$self" ] ;;
esac
`;
const plan = (...dirs) =>
  JSON.stringify({ success: true, data: { changed: dirs.map((rel) => ({ rel })) } });

const PINS = { a: '0.83.13', b: '0.83.14', c: '0.83.14' };
const FOLDERS = 'extensions/a extensions/b';

// A caller repo in real git with folder c on hold; npm is a stub that logs a verify.
const repo = (extra = {}) => {
  const root = mkdtempSync(join(tmpdir(), 'release-own-cli-'));
  const put = (file, text, mode = 0o644) => {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), text);
    chmodSync(join(root, file), mode);
  };
  put('.gitignore', 'node_modules\n/bin\n/tmp\n/log\n/summary\n/plan-*\n/fail-*\n');
  put('.github/scripts/app-sheet-colours.sh', '#!/bin/sh\n', 0o755);
  for (const [name, version] of Object.entries(PINS)) {
    put(`extensions/${name}/package.json`, `{"agentage":{"id":"${name}"}}`);
    put(`extensions/${name}/shared.txt`, name);
    put(`extensions/${name}/node_modules/@agentage/cli/package.json`, JSON.stringify({ version }));
    put(`extensions/${name}/node_modules/.bin/agentage`, CLI, 0o755);
    put(`plan-${name}`, plan(`extensions/${name}`));
  }
  put(
    'bin/npm',
    '#!/bin/sh\n[ "$1" = ci ] || echo "npm $1 $(basename "$PWD")" >> ../../log\n',
    0o755
  );
  put('tmp/.keep', '');
  for (const [file, text] of Object.entries(extra)) put(file, text);
  const git = (...args) => spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  git('init', '-q');
  git('add', '.');
  git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'x');
  git('sparse-checkout', 'set', '--cone', '.github', ...FOLDERS.split(' '));
  const run = (script) => {
    writeFileSync(join(root, 'log'), '');
    const env = {
      PATH: `${join(root, 'bin')}:${process.env.PATH}`,
      FOLDERS,
      RUNNER_TEMP: join(root, 'tmp'),
      GITHUB_STEP_SUMMARY: join(root, 'summary'),
    };
    const got = spawnSync('bash', ['-c', script], { cwd: root, env, encoding: 'utf8' });
    const log = readFileSync(join(root, 'log'), 'utf8').split('\n').filter(Boolean);
    return { ...got, log };
  };
  expect(run(INSTALL).status).toBe(0);
  return { root, put, git, run };
};
const verified = (log) => log.filter((l) => l.startsWith('npm ')).map((l) => l.split(' ')[2]);

describe.skipIf(!hasJq)('the release steps of a repo whose folders pin different clis', () => {
  it('releases each folder with its own cli, which sees only that folder', () => {
    const r = repo();
    const got = r.run(RELEASE);
    expect(got.log).toEqual([
      'a 0.83.13 extensions/a/package.json extension release --changed',
      'b 0.83.14 extensions/b/package.json extension release --changed',
    ]);
    expect(got.status).toBe(0);
    expect(r.git('status', '--porcelain').stdout).toBe('');
    expect(existsSync(join(r.root, 'extensions/a/package.json'))).toBe(true);
    expect(existsSync(join(r.root, 'extensions/c/package.json'))).toBe(false);
  });

  it('releases the other folders when one fails, and is red', () => {
    const got = repo({ 'fail-a': '' }).run(RELEASE);
    expect(got.log).toHaveLength(2);
    expect(got.status).toBe(1);
    expect(got.stdout).toContain('::error::not released: extensions/a');
  });

  it('refuses a folder when another package.json was changed by its verify', () => {
    const r = repo();
    r.put('extensions/b/package.json', '{"changed":true}');
    const got = r.run(RELEASE);
    expect(got.log).toEqual([
      'b 0.83.14 extensions/b/package.json extension release --changed',
      'b: dirty',
    ]);
    expect(got.stderr).toContain('FAIL extensions/a: another package.json');
    expect(got.status).toBe(1);
  });

  it('plans each folder with its own cli and verifies only the changed ones', () => {
    const got = repo({ 'plan-a': plan() }).run(VERIFY);
    expect(got.log).toEqual([
      'a 0.83.13 extensions/a/package.json extension release --changed --dry-run --json',
      'b 0.83.14 extensions/b/package.json extension release --changed --dry-run --json',
      'npm run b',
    ]);
    expect(got.status).toBe(0);
  });

  it('verifies nothing when nothing changed', () => {
    const got = repo({ 'plan-a': plan(), 'plan-b': plan() }).run(VERIFY);
    expect(verified(got.log)).toEqual([]);
    expect(got.stdout).toContain('No extension changed');
  });

  it('verifies a folder whose plan is not JSON', () => {
    const got = repo({ 'plan-a': 'oops', 'plan-b': plan() }).run(VERIFY);
    expect(verified(got.log)).toEqual(['a']);
  });
});
