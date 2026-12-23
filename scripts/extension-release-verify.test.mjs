import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const hasJq = spawnSync('jq', ['--version']).status === 0;
const workflow = readFileSync(
  new URL('../.github/workflows/_extension-release.yml', import.meta.url),
  'utf8'
);
const step = workflow.split('- name: Verify the extensions that this run releases')[1] ?? '';
const script = (step.split('run: |\n')[1] ?? '').split('\n      - ')[0];

const exe = (file, body) => {
  writeFileSync(file, `#!/bin/sh\n${body}\n`);
  chmodSync(file, 0o755);
};

// Runs the step with a fake cli, npm and colour script; returns the folders that were verified.
const verified = (cli) => {
  const root = mkdtempSync(join(tmpdir(), 'release-verify-'));
  for (const dir of ['bin', '.github/scripts', 'extensions/a', 'extensions/b'])
    mkdirSync(join(root, dir), { recursive: true });
  exe(join(root, 'bin/cli'), cli);
  exe(join(root, 'bin/npm'), 'basename "$PWD" >> ../../ran');
  exe(join(root, '.github/scripts/app-sheet-colours.sh'), ':');
  writeFileSync(join(root, 'ran'), '');
  const run = spawnSync('bash', ['-c', script], {
    cwd: root,
    env: {
      PATH: `${join(root, 'bin')}:${process.env.PATH}`,
      CLI: join(root, 'bin/cli'),
      FOLDERS: 'extensions/a extensions/b',
      GITHUB_STEP_SUMMARY: join(root, 'summary'),
    },
  });
  expect(run.status).toBe(0);
  return readFileSync(join(root, 'ran'), 'utf8').split('\n').filter(Boolean);
};

const plan = (changed) => `echo '${JSON.stringify({ success: true, data: { changed } })}'`;

describe.skipIf(!hasJq)('the release verify step', () => {
  it('verifies only the folders of the release plan', () => {
    expect(verified(plan([{ rel: 'extensions/b' }]))).toEqual(['b']);
  });

  it('verifies nothing when nothing changed', () => {
    expect(verified(plan([]))).toEqual([]);
  });

  it('verifies every folder when the plan fails or is not JSON', () => {
    expect(verified('exit 1')).toEqual(['a', 'b']);
    expect(verified('echo oops')).toEqual(['a', 'b']);
  });
});
