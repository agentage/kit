import { request } from 'node:http';
import { rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeIssuer, signedInAuth } from '../../extension/src/test-support/fake-issuer.js';
import { startHarness, tempConfigDir, type Harness } from './test-support/daemon-harness.js';

let h: Harness | undefined;
beforeEach(() => void vi.spyOn(process.stderr, 'write').mockImplementation(() => true));
afterEach(async () => {
  await h?.daemon.stop();
  h = undefined;
  vi.restoreAllMocks();
});

let auth: Awaited<ReturnType<typeof fakeIssuer>>;
beforeAll(async () => (auth = await fakeIssuer({ 'opaque-alice': 'u_alice' })));
afterAll(() => auth.close());

// A long poll: only the route itself can make the daemon see the sign-out.
const started = async (signOut?: (authFile: string) => Promise<void>) => {
  const configDir = await tempConfigDir();
  const authFile = join(configDir, 'auth.json');
  await writeFile(authFile, signedInAuth(auth.issuer, 'opaque-alice'));
  const callback = signOut && vi.fn(() => signOut(authFile));
  h = await startHarness({ configDir, userPollMs: 60_000, ...(callback && { signOut: callback }) });
  return callback;
};

const remove = (authFile: string) => rm(authFile);

const own = () => `http://127.0.0.1:${h!.daemon.port}`;
const session = async () => (await h!.call('GET', '/shell/session')).body;
const post = (origin?: string) =>
  fetch(`${own()}/shell/sign-out`, { method: 'POST', headers: origin ? { origin } : {} });
const codeOf = async (res: Response) => ((await res.json()) as { error: { code: string } }).error;

describe('the sign-out of the daemon', () => {
  it('without the callback: no link in the session and no route', async () => {
    await started();
    expect(await session()).toMatchObject({ signOut: null, user: { id: 'u_alice' } });
    expect((await post(own())).status).toBe(404);
  });

  it('a post of its own page runs the callback and the session is signed out at once', async () => {
    const callback = await started(remove);
    expect(await session()).toMatchObject({ signOut: '/shell/sign-out' });
    const res = await post(own());
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toEqual({ success: true });
    expect(callback).toHaveBeenCalledTimes(1);
    expect(await session()).toMatchObject({ signOut: null, user: null });
  });

  it('the page at localhost is its own origin too', async () => {
    await started(remove);
    const origin = `http://localhost:${h!.daemon.port}`;
    // fetch cannot set Host: node:http names the host the page was opened at.
    const status = await new Promise((resolve, reject) => {
      const headers = { origin, host: new URL(origin).host };
      request(`${own()}/shell/sign-out`, { method: 'POST', headers }, (res) => {
        res.resume();
        resolve(res.statusCode);
      })
        .on('error', reject)
        .end();
    });
    expect(status).toBe(200);
  });

  it('a foreign origin, the other loopback name or no Origin is 403 and nothing runs', async () => {
    const callback = await started(remove);
    const port = h!.daemon.port;
    for (const origin of ['https://evil.test', `http://localhost:${port}`, undefined]) {
      const res = await post(origin);
      expect([origin, res.status, (await codeOf(res)).code]).toEqual([origin, 403, 'FORBIDDEN']);
    }
    expect(callback).not.toHaveBeenCalled();
    expect(await session()).toMatchObject({ user: { id: 'u_alice' } });
  });

  it.each([
    ['throws', () => Promise.reject(new Error('disk full'))],
    ['leaves the user in auth.json', () => Promise.resolve()],
  ])('a callback that %s is a 500 and the session stays', async (_what, signOut) => {
    await started(signOut);
    const res = await post(own());
    expect([res.status, (await codeOf(res)).code]).toEqual([500, 'INTERNAL']);
    expect(await session()).toMatchObject({
      signOut: '/shell/sign-out',
      user: { id: 'u_alice' },
    });
  });
});
