// The built entry as the image runs it: dist/main.js with only files and env, then SIGTERM.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { SERVICE_HEADER } from './keys.js';
import { fixtureDir, KEYS } from './test-support/fixture.js';

const MAIN = fileURLToPath(new URL('../dist/main.js', import.meta.url));
const PORT = 20000 + (process.pid % 10000);

const callerOf = async (url: string) => {
  for (let i = 0; i < 100; i++) {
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
    const child = spawn(process.execPath, [MAIN], { env: { ...env, PORT: String(PORT) } });
    const exited = once(child, 'exit');
    const { error } = (await callerOf(`http://127.0.0.1:${PORT}`)) ?? {};
    expect(error).toMatchObject({ message: 'Needs Bearer aga_<exchange token>' });
    child.kill('SIGTERM');
    expect((await exited)[0]).toBe(0);
    const bad = spawn(process.execPath, [MAIN], { env: { ...env, AGENTAGE_DATA_KEYS_DIR: dir } });
    expect((await once(bad, 'exit'))[0]).toBe(1);
  });
});
