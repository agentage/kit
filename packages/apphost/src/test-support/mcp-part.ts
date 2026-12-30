import { docOf, type Started, upstream } from './cloud-start.js';
import { ISSUER, jwtOf } from './exchange-auth.js';

type Json = Record<string, unknown>;

export const LOCAL = {
  STUB_LOOPBACK_HTTP: '1',
  AGENTAGE_ISSUER: ISSUER,
  AGENTAGE_EXCHANGE_ALL: '1',
};
export const PAT = `aga_${jwtOf({ jti: `tok_${'a'.repeat(20)}`, scope: 'gate:read' })}`;
export const SENT = {
  'content-type': 'application/json',
  accept: 'application/json, text/event-stream',
  authorization: `Bearer ${PAT}`,
  cookie: 'better-auth.session_token=s1.sig',
};

// A part that records its calls and gives one tool.
export const partOf = async (id: string, serves = ['mcp']) => {
  const up = await upstream(docOf(id, serves));
  const calls: { method: string; headers: Json }[] = [];
  up.custom = (req, res) => {
    if (req.url !== `/mcp/${id}`) return false;
    let text = '';
    req.on('data', (chunk) => (text += String(chunk)));
    req.on('end', () => {
      const { method } = JSON.parse(text) as { method: string };
      calls.push({ method, headers: req.headers });
      const result = method === 'tools/list' ? { tools: [{ name: `${id}_a` }] } : { from: id };
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result }));
    });
    return true;
  };
  return { id, up, calls, serves };
};
export type Part = Awaited<ReturnType<typeof partOf>>;

export const rowsOf = (parts: Part[]) => ({
  extensions: parts.map(({ id, serves }) => ({
    id,
    expose: Object.fromEntries(serves.map((part) => [part, 'public'])),
  })),
  upstreams: parts.map(({ id, up }) => ({ id, address: up.address })),
});

export const askerOf = (call: Started['call']) => {
  const ask = async (method: string, params: Json = {}) => {
    const body = JSON.stringify({ jsonrpc: '2.0', id: 7, method, params });
    const answer = await call('/mcp', { method: 'POST', headers: SENT, body });
    const data = answer.body.split('\n').find((line) => line.startsWith('data:'));
    return JSON.parse(data?.slice(5) ?? answer.body) as { result?: Json; error?: Json };
  };
  const names = async () =>
    ((await ask('tools/list')).result?.['tools'] as { name: string }[]).map((t) => t.name);
  return { ask, names };
};
