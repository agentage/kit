// The built entry as the image runs it: dist/main.js with only files and env, then SIGTERM.
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { chmodSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { SERVICE_HEADER } from './keys.js';
import { fixtureDir, KEYS } from './test-support/fixture.js';

const MAIN = fileURLToPath(new URL('../dist/main.js', import.meta.url));
const PORT = 20000 + (process.pid % 10000);

const callerOf = async (url: string) => {
  for (;;) {
    const headers = { [SERVICE_HEADER]: KEYS.notes.service };
    const res = await fetch(`${url}/v1/db/lite/sql`, { method: 'POST', headers }).catch(
      () => undefined
    );
    if (res) return (await res.json()) as { error: unknown };
    await new Promise((r) => setTimeout(r, 50));
  }
  return undefined;
};

describe('the built data service', () => {
  it('starts from dist, checks key then token, stops on SIGTERM with 0; a bad key exits 1', async () => {
    const { dir, env } = fixtureDir();
    const socket = String(env['AGENTAGE_DATA_OPS_SOCKET']);
    const child = spawn(process.execPath, [MAIN], { env: { ...env, PORT: String(PORT) } });
    const exited = once(child, 'exit');
    const { error } = (await callerOf(`http://127.0.0.1:${PORT}`)) ?? {};
    expect(error).toMatchObject({ message: 'Needs Bearer aga_<exchange token>' });
    // The ops socket is there while the service runs, and its file goes with the stop.
    expect(existsSync(socket)).toBe(true);
    child.kill('SIGTERM');
    expect((await exited)[0]).toBe(0);
    expect(existsSync(socket)).toBe(false);
    const bad = spawn(process.execPath, [MAIN], { env: { ...env, AGENTAGE_DATA_KEYS_DIR: dir } });
    expect((await once(bad, 'exit'))[0]).toBe(1);
    // A socket path that is not absolute is a bad setting: the start refuses before the port opens.
    const relative = spawn(process.execPath, [MAIN], {
      env: { ...env, AGENTAGE_DATA_OPS_SOCKET: 'ops.sock' },
    });
    expect((await once(relative, 'exit'))[0]).toBe(1);
  });

  it('removes at its start a staging folder of migrations that a crash left', async () => {
    const { env } = fixtureDir();
    const stale = join(env['AGENTAGE_DATA_DIR'], '_migrations', 'notes', `.stage-${randomUUID()}`);
    mkdirSync(join(stale, 'sql'), { recursive: true });
    const child = spawn(process.execPath, [MAIN], { env: { ...env, PORT: String(PORT) } });
    try {
      await callerOf(`http://127.0.0.1:${PORT}`);
      expect(existsSync(stale)).toBe(false);
    } finally {
      child.kill('SIGTERM');
      await once(child, 'exit');
    }
  });

  it('starts with a warning when a staging folder cannot be removed', async () => {
    const { env } = fixtureDir();
    const ext = join(env['AGENTAGE_DATA_DIR'], '_migrations', 'notes');
    mkdirSync(join(ext, `.stage-${randomUUID()}`), { recursive: true });
    // No write on the folder of the extension: its staging folder cannot go.
    chmodSync(ext, 0o500);
    const child = spawn(process.execPath, [MAIN], { env: { ...env, PORT: String(PORT) } });
    const said: Buffer[] = [];
    child.stdout?.on('data', (c: Buffer) => void said.push(c));
    child.stderr?.on('data', (c: Buffer) => void said.push(c));
    try {
      await callerOf(`http://127.0.0.1:${PORT}`);
      expect(Buffer.concat(said).toString()).toContain(
        'staging folders of migrations were not cleaned'
      );
    } finally {
      child.kill('SIGTERM');
      await once(child, 'exit');
      chmodSync(ext, 0o700);
    }
  });
});
