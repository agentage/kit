import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const hasJq = spawnSync('jq', ['--version']).status === 0;

// The `run: |` script of a named step, so the test runs what the runner runs.
const scriptOf = (file, name) => {
  const text = readFileSync(new URL(`../.github/workflows/${file}`, import.meta.url), 'utf8');
  const step = text.split(`- name: ${name}\n`)[1] ?? '';
  return (step.split('run: |\n')[1] ?? '').split(/\n\s*\n|\n {6}[-#]/)[0];
};

const run = (script, files) => {
  const cwd = mkdtempSync(join(tmpdir(), 'caller-step-'));
  for (const [file, text] of Object.entries({ out: '', env: '', ...files })) {
    mkdirSync(join(cwd, file, '..'), { recursive: true });
    writeFileSync(join(cwd, file), text);
  }
  // The sparse checkout of a held folder is git's work: a stub records nothing and succeeds.
  writeFileSync(join(cwd, 'git'), '#!/bin/sh\n', { mode: 0o755 });
  const env = {
    PATH: `${cwd}:${process.env.PATH}`,
    GITHUB_OUTPUT: join(cwd, 'out'),
    GITHUB_ENV: join(cwd, 'env'),
  };
  const got = spawnSync('bash', ['-c', script], { cwd, env, encoding: 'utf8' });
  const read = (f) => readFileSync(join(cwd, f), 'utf8');
  return { ...got, out: read('out'), env: read('env') };
};

const hold = scriptOf(
  '_extension-release.yml',
  'Hold the extensions named in .github/release-hold'
);
const folders = { 'extensions/a/package.json': '{}', 'extensions/b/package.json': '{}' };
const held = (text) => run(hold, { ...folders, '.github/release-hold': text });

describe('the release hold step', () => {
  it('leaves a held folder out, with its reason', () => {
    const got = held('# c\n\na its images are not writable\n');
    expect(got.stdout).toContain('AMBER a: not released: its images are not writable');
    expect(got.out).toContain('folders=extensions/b\n');
  });

  it('keeps every folder when the caller has no hold file', () => {
    expect(run(hold, folders).out).toContain('folders=extensions/a extensions/b\n');
  });

  it('fails on a line without a reason', () => {
    const got = held('b\n');
    expect(got.status).not.toBe(0);
    expect(got.stderr).toContain('line 1 names b without a reason');
  });
});

describe.skipIf(!hasJq)('the secrets-off step', () => {
  it('sets every declared secret off, a name or an object', () => {
    const pkg = { agentage: { secrets: ['release-read', { name: 'db-url' }] } };
    const script = scriptOf('_extension-ci.yml', 'Every declared secret is off');
    const got = run(script, { 'package.json': JSON.stringify(pkg) });
    expect(got.env).toBe('AGENTAGE_SECRET_RELEASE_READ=off\nAGENTAGE_SECRET_DB_URL=off\n');
  });
});
