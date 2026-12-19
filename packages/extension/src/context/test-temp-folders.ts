import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const made = new Set<string>();
let hooked = false;

// Sync on purpose: a process exit hook cannot await. Only folders this process made are removed.
export const removeLeftoverTempFolders = (): void => {
  for (const dir of made) {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // The exit hook cannot report or retry; the folder stays for the OS temp clean-up.
    }
  }
  made.clear();
};

export const makeTempFolder = (prefix: string): string => {
  if (!hooked) {
    hooked = true;
    process.on('exit', removeLeftoverTempFolders);
  }
  const dir = mkdtempSync(join(tmpdir(), prefix));
  made.add(dir);
  return dir;
};

export const removeTempFolder = (dir: string): void => {
  made.delete(dir);
  rmSync(dir, { recursive: true, force: true });
};
