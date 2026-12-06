// The built service in a child: a flood of 7 MiB bodies from one key, and the parent's RSS.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { SERVICE_HEADER } from './keys.js';
import { fixtureDir, KEYS } from './test-support/fixture.js';
import { until } from './test-support/until.js';

const MAIN = fileURLToPath(new URL('../dist/main.js', import.meta.url));
const PORT = 30000 + (process.pid % 10000);
const MIB = 2 ** 20;
const BIG = Buffer.alloc(7 * MIB, 'x');

const send = async (key: string, body = BIG): Promise<number> => {
  const headers = { [SERVICE_HEADER]: key, 'content-type': 'application/json' };
  const url = `http://127.0.0.1:${PORT}/v1/db/lite/sql`;
  const res = await fetch(url, { method: 'POST', headers, body }).catch(() => undefined);
  return res?.status ?? 0;
};

const hwmMb = (pid: number): number | undefined => {
  try {
    const kb = /VmHWM:\s+(\d+)/.exec(readFileSync(`/proc/${pid}/status`, 'utf8'))?.[1];
    return kb === undefined ? undefined : Number(kb) / 1024;
  } catch {
    return undefined;
  }
};

describe('a flood of request bodies', () => {
  it('429s the flooder, serves the other extension, and keeps the parent under 256 MiB', async () => {
    const { env } = fixtureDir();
    const args = ['--max-old-space-size=96', MAIN];
    const child = spawn(process.execPath, args, { env: { ...env, PORT: String(PORT) } });
    const exited = once(child, 'exit');
    let gone = false;
    void exited.then(() => (gone = true));
    await until(async () => gone || (await send(KEYS.tasks.service, Buffer.from('{}'))) !== 0);
    const flood = Array.from({ length: 24 }, () => send(KEYS.notes.service));
    const others = Array.from({ length: 4 }, () => send(KEYS.tasks.service, Buffer.from('{}')));
    const [floodCodes, otherCodes] = await Promise.all([Promise.all(flood), Promise.all(others)]);
    const peak = hwmMb(child.pid as number);
    child.kill('SIGTERM');
    await exited;
    expect(floodCodes.filter((c) => c === 429).length).toBeGreaterThan(0);
    expect(otherCodes.every((c) => c === 401)).toBe(true);
    if (peak !== undefined) expect(peak).toBeLessThan(256);
  }, 60_000);
});
