import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { gitOutput, prepareGit, type GitStart } from './git-process.js';

let start: GitStart;
// Git commands through an alias, which runs a shell command. WAIT takes half a second. BG exits at once
// with 0, and a child of it holds the output of git for half a second more.
const WAIT = ['-c', 'alias.wait=!sleep 0.5', 'wait'];
const BG = ['-c', 'alias.bg=!sleep 0.5 &', 'bg'];
const dir = () => mkdtempSync(join(tmpdir(), 'git-output-'));

beforeAll(async () => {
  start = (await prepareGit(64))!;
});

describe('the time cap of a short git command', () => {
  it('stops a command that runs over the cap and answers undefined', async () => {
    const began = Date.now();
    expect(await gitOutput(start, dir(), WAIT, 4096, 100)).toBeUndefined();
    expect(Date.now() - began).toBeLessThan(450);
  });

  it('answers undefined when the cap is over, also when git exited 0 and a child holds its output', async () => {
    expect(await gitOutput(start, dir(), BG, 4096, 100)).toBeUndefined();
  });

  it('changes nothing under the cap', async () => {
    expect(await gitOutput(start, dir(), ['--version'])).toMatch(/^git version /);
    expect(await gitOutput(start, dir(), WAIT, 4096, 10_000)).toBe('');
    expect(await gitOutput(start, dir(), BG, 4096, 10_000)).toBe('');
  });
});
