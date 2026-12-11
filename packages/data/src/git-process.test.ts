import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { gitOutput, prepareGit, type GitStart } from './git-process.js';

let start: GitStart;
// A git command that takes a second: the alias runs a shell command.
const WAIT = ['-c', 'alias.wait=!sleep 1', 'wait'];
const dir = () => mkdtempSync(join(tmpdir(), 'git-output-'));

beforeAll(async () => {
  start = (await prepareGit(64))!;
});

describe('the time cap of a short git command', () => {
  it('stops a command that runs over the cap and answers undefined, also when git exits 0 after the stop', async () => {
    expect(await gitOutput(start, dir(), ['--version'], 4096, 1)).toBeUndefined();
    const began = Date.now();
    expect(await gitOutput(start, dir(), WAIT, 4096, 300)).toBeUndefined();
    expect(Date.now() - began).toBeLessThan(900);
  });

  it('changes nothing under the cap', async () => {
    expect(await gitOutput(start, dir(), ['--version'])).toMatch(/^git version /);
    expect(await gitOutput(start, dir(), WAIT, 4096, 10_000)).toBe('');
  });
});
