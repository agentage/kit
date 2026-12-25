import { afterEach, describe, expect, it } from 'vitest';
import {
  closeUpstreams,
  cloudEnv,
  docOf,
  OWN,
  startCloud,
  type Started,
  upstream,
} from '../test-support/cloud-start.js';
import { exchangeAuth, ISSUER } from '../test-support/exchange-auth.js';

let host: Started | undefined;
afterEach(async () => {
  await host?.stop();
  host = undefined;
  closeUpstreams();
});

const META = '/.well-known/oauth-protected-resource';
const documentAt = (resource: string, scopes?: string[]) => ({
  resource,
  authorization_servers: [ISSUER],
  ...(scopes && { scopes_supported: scopes }),
  bearer_methods_supported: ['header'],
});
const PART = documentAt(`${OWN}/mcp/alpha`, ['alpha:read', 'alpha:write']);
const THROUGH = { 'x-forwarded-host': 'old.example.com' };

const start = async (view?: string) => {
  const ids = ['alpha', 'mcps', 'eye'];
  const ups = await Promise.all(ids.map((id) => upstream(docOf(id, ['api', 'mcp']))));
  for (const up of ups)
    up.custom = (req, res) => {
      if (req.url !== `${META}/mcp/alpha`) return false;
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(PART));
      return true;
    };
  const rows = {
    extensions: ids.map((id) => ({ id, expose: { api: 'public', mcp: 'public' } })),
    upstreams: ids.map((id, i) => ({ id, address: ups[i]?.address ?? '' })),
    gateway: { enabled: true, sources: ['alpha'], ...(view !== undefined && { view }) },
    aliases: [{ origin: 'https://old.example.com', path: '/mcp', to: '/mcp/alpha' }],
  };
  const env = { AGENTAGE_ISSUER: ISSUER, AGENTAGE_EXCHANGE_ALL: '1' };
  const started = await startCloud(await cloudEnv(rows, env), { fetcher: exchangeAuth().fetcher });
  host = started;
  const document = async (path: string, headers = {}) =>
    JSON.parse((await started.call(`${META}${path}`, { headers })).body) as unknown;
  return { call: started.call, document };
};

describe('the scopes in the document of /mcp', () => {
  it('are the ones of a gateway token, with the mcps view', async () => {
    const { document } = await start('mcps');
    const scopes = ['mcps:read', 'mcps:write', 'offline_access'];
    expect(await document('/mcp')).toEqual(documentAt(`${OWN}/mcp`, scopes));
  });

  it.each([
    ['no view', undefined],
    ['another view', 'eye'],
  ])('are not named with %s', async (_name, view) => {
    const { document } = await start(view);
    expect(await document('/mcp')).toEqual(documentAt(`${OWN}/mcp`));
  });

  it('do not change the document of a part or of an alias, or the 401 of /mcp', async () => {
    const { call, document } = await start('mcps');
    expect(await document('/mcp/alpha')).toEqual(PART);
    const alias = { ...PART, resource: 'https://old.example.com/mcp' };
    expect(await document('/mcp', THROUGH)).toEqual(alias);
    const refused = await call('/mcp', { method: 'POST', body: '{}' });
    const challenge = `Bearer resource_metadata="${OWN}${META}/mcp"`;
    expect([refused.status, refused.headers['www-authenticate']]).toEqual([401, challenge]);
  });
});
