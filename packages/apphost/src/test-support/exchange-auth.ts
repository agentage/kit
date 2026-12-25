// A fake auth for exchange-all: each input gets an xt_ token of the asked id, or `status(input)`.
export interface ExchangeCall {
  authorization: string | null;
  cookie: string | null;
  body: { extension: string; access?: string };
  routerKey: string | null;
}

export const ISSUER = 'https://auth.next.agentage.io';
const seg = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');

// A token of the JWT shape (unsigned: the router never verifies what auth answers).
export const jwtOf = (claims: object) => `${seg({ alg: 'EdDSA' })}.${seg(claims)}.c2ln`;

export const xtOf = (extension: string, n: number) =>
  `aga_${jwtOf({ jti: `xt_${String(n).padStart(20, '0')}`, sub: 'u1', scope: `${extension}:write` })}`;

export const exchangeAuth = (status: (input: string, extension: string) => number = () => 201) => {
  const calls: ExchangeCall[] = [];
  const state = { retryAfter: '', expiresAt: '', delayMs: 0 };
  const fetcher: typeof fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (url.hostname === '127.0.0.1') return fetch(input, init);
    const headers = new Headers(init?.headers);
    const body = JSON.parse(String(init?.body)) as ExchangeCall['body'];
    const [authorization, cookie] = [headers.get('authorization'), headers.get('cookie')];
    const n = calls.push({
      authorization,
      cookie,
      body,
      routerKey: headers.get('x-agentage-router-key'),
    });
    await new Promise((resolve) => setTimeout(resolve, state.delayMs));
    const code = status(authorization ?? cookie ?? '', body.extension);
    if (code === 0) throw new TypeError('fetch failed');
    if (code !== 201)
      return new Response('{}', { status: code, headers: { 'retry-after': state.retryAfter } });
    const expiresAt = state.expiresAt || new Date(Date.now() + 300_000).toISOString();
    const token = xtOf(body.extension, n);
    return Response.json({ data: { token, user: { id: 'u1' }, expiresAt } }, { status: 201 });
  };
  return { calls, fetcher, state };
};
