import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { cloudLog } from './cloud-host.js';
import {
  closeUpstreams,
  cloudEnv,
  docOf,
  startCloud,
  type Started,
  upstream,
} from './test-support/cloud-start.js';
import { exchangeAuth, ISSUER } from './test-support/exchange-auth.js';

let host: Started | undefined;
afterEach(async () => {
  await host?.stop();
  host = undefined;
  closeUpstreams();
});

const KEY = 'ab'.repeat(32);
const HEADER = 'x-agentage-router-key';
const COOKIE = { cookie: 'better-auth.session_token=s1.sig' };

const keyFile = async (text: string) => {
  const file = join(await mkdtemp(join(tmpdir(), 'router-key-')), 'key');
  await writeFile(file, text);
  return file;
};

const start = async (extra: Record<string, string>, texts: string[] = []) => {
  const echo = await upstream(docOf('echo', ['api', 'mcp', 'app']));
  const expose = {
    api: 'public',
    mcp: 'public',
    app: 'public',
  };
  const upstreams = [{ id: 'echo', address: echo.address }];
  const env = { AGENTAGE_ISSUER: ISSUER, ...extra };
  const auth = exchangeAuth();
  const log = cloudLog('0.0.0', (text) => texts.push(text));
  const rows = { extensions: [{ id: 'echo', expose }], upstreams };
  host = await startCloud(await cloudEnv(rows, env), { fetcher: auth.fetcher, log });
  return { echo, auth, call: host.call };
};

describe('AGENTAGE_ROUTER_KEY_FILE: the router key goes to auth on the exchange call', () => {
  it('sends the key (one trailing newline cut) on the exchange', async () => {
    const file = await keyFile(`${KEY}\n`);
    const { auth, call } = await start({ AGENTAGE_ROUTER_KEY_FILE: file });
    await call('/api/echo/x', { headers: COOKIE });
    expect(auth.calls.map((c) => c.routerKey)).toEqual([KEY]);
  });

  it('sends no header with the env unset', async () => {
    const { auth, call } = await start({});
    await call('/api/echo/x', { headers: COOKIE });
    expect(auth.calls).toHaveLength(1);
    expect(auth.calls[0]?.routerKey).toBeNull();
  });

  it('replaces a key the client sends with its own and never sends one it has not', async () => {
    const { auth, call } = await start({ AGENTAGE_ROUTER_KEY_FILE: await keyFile(KEY) });
    await call('/api/echo/x', { headers: { ...COOKIE, [HEADER]: 'f'.repeat(64) } });
    expect(auth.calls.map((c) => c.routerKey)).toEqual([KEY]);
    const plain = await start({});
    await plain.call('/api/echo/x', { headers: { ...COOKIE, [HEADER]: 'f'.repeat(64) } });
    expect(plain.auth.calls[0]?.routerKey).toBeNull();
  });
});

describe('a bad key file refuses the start and never prints the content', () => {
  const SECRET = 'Secret-Looking-Value-0123';
  it.each([
    [
      'a missing file',
      async () => join(tmpdir(), 'no-such-router-key'),
      /cannot read it \(ENOENT\)/,
    ],
    ['a folder', async () => mkdtemp(join(tmpdir(), 'router-key-')), /cannot read it \(EISDIR\)/],
    ['a malformed key', () => keyFile(SECRET), /not 64 lower-case hex/],
    ['an upper-case key', () => keyFile(KEY.toUpperCase()), /not 64 lower-case hex/],
    ['a key with two newlines', () => keyFile(`${KEY}\n\n`), /not 64 lower-case hex/],
    ['an empty file', () => keyFile(''), /not 64 lower-case hex/],
  ])('%s', async (_name, make, message) => {
    const file = await make();
    const refused = start({ AGENTAGE_ROUTER_KEY_FILE: file });
    await expect(refused).rejects.toThrow(message);
    await refused.catch((err: Error) => expect(err.message).not.toContain(SECRET));
  });
});

describe('the router key never reaches a part or a log', () => {
  const PATHS = ['/api/echo/x', '/mcp/echo', '/files/echo/x', '/connector/echo', '/app/echo/x'];
  const sent = { [HEADER]: KEY, 'x-agentage-router-key-b': KEY };

  it.each(PATHS)('%s: a client-sent key is stripped', async (path) => {
    const { echo, call } = await start({ AGENTAGE_ROUTER_KEY_FILE: await keyFile(KEY) });
    await call(path, { headers: { ...COOKIE, ...sent } });
    const seen = echo.seen.at(-1)?.headers ?? {};
    expect(echo.seen).not.toHaveLength(0);
    expect(JSON.stringify(seen)).not.toContain(KEY);
    expect(seen).not.toHaveProperty(HEADER);
  });

  it('a record route strips it too', async () => {
    const { echo, call } = await start({ AGENTAGE_ROUTER_KEY_FILE: await keyFile(KEY) });
    const heard: string[] = [];
    echo.custom = (req) => (heard.push(JSON.stringify(req.headers)), false);
    await call('/echo/.well-known/agentage-extension.json', { headers: sent });
    expect(heard.length).toBeGreaterThan(0);
    expect(heard.join()).not.toContain(KEY);
  });

  it('no log line holds the key', async () => {
    const texts: string[] = [];
    const { call } = await start({ AGENTAGE_ROUTER_KEY_FILE: await keyFile(KEY) }, texts);
    await call('/api/echo/x', { headers: { ...COOKIE, ...sent } });
    await host?.stop();
    expect(texts.length).toBeGreaterThan(0);
    expect(texts.join('\n')).not.toContain(KEY);
  });
});
