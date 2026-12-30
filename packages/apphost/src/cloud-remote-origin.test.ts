import { afterEach, describe, expect, it, vi } from 'vitest';
import { remoteApi, type RemoteHost, remoteOf } from './cloud-remote.js';
import { closeUpstreams, cloudEnv, CORE, OWN, startCloud } from './test-support/cloud-start.js';
import { exchangeAuth, ISSUER } from './test-support/exchange-auth.js';

afterEach(closeUpstreams);

const hostOf = (origin: string, core = CORE): RemoteHost | undefined =>
  remoteOf(
    { remotes: [{ id: 'catalog', origin }] },
    { core, own: OWN, installationFile: 'installation.json' }
  )?.get('catalog');

describe('the origin of a remote row', () => {
  it.each([CORE, 'https://agentage.io', 'http://localhost:4000', 'http://127.0.0.1:4000'])(
    '{core} is %s as set',
    (core) => expect(hostOf('{core}', core)).toEqual({ name: 'core', origin: core })
  );

  it.each([
    ['https://core.agentage.io', 'https://catalog.agentage.io'],
    ['https://platform.next.agentage.io', 'https://catalog.next.agentage.io'],
    ['https://core.agentage.io:8443', 'https://catalog.agentage.io:8443'],
  ])('{catalog} beside %s is %s', (core, origin) =>
    expect(hostOf('{catalog}', core)).toEqual({ name: 'catalog', origin })
  );

  it.each([
    'https://agentage.io',
    // The last dot is no label: without the check this is https://catalog.io.
    'https://agentage.io.',
    'https://core.localhost',
    'http://localhost:4000',
    'https://127.0.0.1:9',
    'https://[::1]:9',
  ])('{catalog} beside %s refuses and names the row', (core) =>
    expect(() => hostOf('{catalog}', core)).toThrow(
      'installation.json: remotes: catalog has the origin {catalog}, but AGENTAGE_CORE_URL is not https://<host>.<domain>'
    )
  );

  it('a name that a URL cannot hold refuses: it never falls back to core', () => {
    expect(() => hostOf('{xn--a}')).toThrow(/catalog has the origin \{xn--a\}/);
  });

  it('a row that names this host refuses', () => {
    expect(() => hostOf('{platform-host}')).toThrow(
      /remotes: catalog has the origin \{platform-host\}, which is this host/
    );
  });
});

describe('the start with a remote of another host', () => {
  const start = async (origin: string) => {
    const files = { extensions: [], upstreams: [], remotes: [{ id: 'catalog', origin }] };
    const asked: string[] = [];
    const auth = exchangeAuth();
    const fetcher: typeof fetch = async (input, init) => {
      const { origin: at, pathname } = new URL(String(input));
      if (at === ISSUER) return auth.fetcher(input, init);
      asked.push(`${at}${pathname}`);
      return new Response(null, { status: 302, headers: { location: 'https://evil.example/' } });
    };
    const env = await cloudEnv(files, { AGENTAGE_ISSUER: ISSUER });
    return { asked, host: await startCloud(env, { fetcher }) };
  };

  it.each(['{platform-host}', 'https://evil.example', '{evil.example}'])('refuses %s', (origin) =>
    expect(start(origin)).rejects.toThrow(/remotes/)
  );

  it('follows no redirect of that host', async () => {
    const { asked, host } = await start('{catalog}');
    const { status } = await host.call('/api/catalog/x');
    await host.stop();
    expect([status, asked]).toEqual([502, ['https://catalog.next.agentage.io/api/catalog/x']]);
  });

  it('a request target of another origin is refused before the call', async () => {
    const fetcher = vi.fn<typeof fetch>();
    const remote = new Map([['catalog', { name: 'catalog', origin: 'https://catalog.b.io' }]]);
    const api = remoteApi(remote, { forward: async () => ({}) } as never, fetcher);
    const path = '/api/catalog/x';
    const req = { method: 'GET', headers: {}, path, originalUrl: `https://evil.example${path}` };
    const sent = api(req as never, { locals: {} } as never, vi.fn());
    await expect(sent).rejects.toThrow('path leaves the upstream');
    expect(fetcher).not.toHaveBeenCalled();
  });
});
