import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type AgentEngine, type RunResult } from '@agentage/extension/agents';
import { expect, it, vi } from 'vitest';
import { withWorkDir, workDirOf } from './agent-work-dir.js';
import { copilotSpec } from './test-support/copilot-run.js';
import { tempConfigDir } from './test-support/daemon-harness.js';

const log = { warn: vi.fn() } as never;
const setup = async (start: AgentEngine['start']) => {
  const configDir = await tempConfigDir();
  const workDir = workDirOf(configDir, 'run_1');
  const { start: begin, idle } = withWorkDir({ start }, log, configDir);
  return { workDir, idle, run: () => begin(copilotSpec({ workDir }), () => undefined) };
};

it('is there before the engine starts and stays until the engine has stopped', async () => {
  const { promise: stopped, resolve } = Promise.withResolvers<void>();
  const done = Promise.resolve({ status: 'cancelled' } as RunResult);
  const { workDir, idle, run } = await setup(async (spec) => {
    expect(statSync(spec.workDir).mode & 0o777).toBe(0o700);
    return { done, stopped, answer: async () => undefined, cancel: async () => undefined };
  });
  await (
    await run()
  ).done;
  const gone = vi.fn();
  const idled = idle().then(gone);
  await new Promise((later) => setTimeout(later, 20));
  expect([existsSync(workDir), gone.mock.calls.length]).toEqual([true, 0]);
  resolve();
  await idled;
  expect(existsSync(workDir)).toBe(false);
});

it('is removed when the engine does not start', async () => {
  const { workDir, idle, run } = await setup(() => Promise.reject(new Error('no')));
  await expect(run()).rejects.toThrow('no');
  await idle();
  expect(existsSync(workDir)).toBe(false);
});

it('keeps a folder that is not in the work root of the host', async () => {
  const configDir = await tempConfigDir();
  const workDir = join(await tempConfigDir(), 'agents', 'work', 'notes');
  const engine = { start: () => Promise.reject(new Error('no')) };
  const { start, idle } = withWorkDir(engine, log, configDir);
  await expect(start(copilotSpec({ workDir }), () => undefined)).rejects.toThrow('no');
  await idle();
  expect(existsSync(workDir)).toBe(true);
});

it('removes nothing when the folder cannot be made', async () => {
  const configDir = await tempConfigDir();
  const file = join(configDir, 'agents');
  writeFileSync(file, 'x');
  const { start, idle } = withWorkDir({ start: vi.fn() }, log, configDir);
  await expect(
    start(copilotSpec({ workDir: join(file, 'work', 'run_1') }), () => undefined)
  ).rejects.toThrow();
  await idle();
  expect(readFileSync(file, 'utf8')).toBe('x');
});
