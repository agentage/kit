import { mkdir, rm } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { type AgentEngine } from '@agentage/extension/agents';
import { type Log } from '@agentage/extension/internal';

const workRoot = (configDir: string): string => join(configDir, 'agents', 'work');
const remove = (dir: string) => rm(dir, { recursive: true, force: true, maxRetries: 3 });
// A spec from another caller must never make the host remove a folder outside its work root.
const inWorkRoot = (dir: string): boolean =>
  basename(dirname(dir)) === 'work' && basename(dirname(dirname(dir))) === 'agents';

export const workDirOf = (configDir: string, run: string): string => join(workRoot(configDir), run);

// At the start of the daemon only: a folder that is there was left by a crash.
export const clearWorkDirs = (configDir: string): Promise<void> => remove(workRoot(configDir));

export interface WorkDirEngine extends AgentEngine {
  // Resolves when each engine has stopped and its folder is gone.
  idle(): Promise<void>;
}

// The engine may write to the folder until it has stopped, which can be after the end of the run.
export const withWorkDir = (engine: AgentEngine, log: Log): WorkDirEngine => {
  const open = new Set<Promise<void>>();
  const start: AgentEngine['start'] = (spec, emit) => {
    let created = false;
    const started = mkdir(spec.workDir, { recursive: true, mode: 0o700 }).then(() => {
      created = true;
      return engine.start(spec, emit);
    });
    const gone = started
      .then(async ({ stopped, done }) => void (await (stopped ?? done)))
      .catch(() => undefined)
      .then(() => (created && inWorkRoot(spec.workDir) ? remove(spec.workDir) : undefined))
      .catch((err: Error) => log.warn('a work folder was not removed', { reason: err.message }))
      .finally(() => open.delete(gone));
    open.add(gone);
    return started;
  };
  return { start, idle: async () => void (await Promise.all(open)) };
};
