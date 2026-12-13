// A fake of the actor routes of auth as a fetch: grants of each user, answers in the real envelope.
export interface FakeAuth {
  fetch: typeof fetch;
  // user -> granted scopes; a user not here has no grant.
  grants: Map<string, string[]>;
  calls: { route: string; body: Record<string, unknown>; key: string | null }[];
  // The next answers of the mint route, before the grant is read: a status, or 'network' (fetch throws).
  next: (number | 'network')[];
}

const b64 = (v: object) => Buffer.from(JSON.stringify(v)).toString('base64url');

// An unsigned token of the exchange shape; the kit reads only its life.
export const fakeToken = (claims: Record<string, unknown>) =>
  `aga_${b64({ alg: 'EdDSA', typ: 'at+jwt' })}.${b64(claims)}.sig`;

export const fakeAuth = (
  ext: string,
  sign: (sub: string, scope: string, run: string) => Promise<string> | string = (sub, scope) => {
    const iat = Math.floor(Date.now() / 1000);
    return fakeToken({ sub, scope, iat, exp: iat + 300, jti: `xt_${'0'.repeat(20)}` });
  }
): FakeAuth => {
  const auth: FakeAuth = { grants: new Map(), calls: [], next: [], fetch: undefined as never };
  const answer = (status: number, body: unknown, headers: Record<string, string> = {}) =>
    Response.json(body, { status, headers });
  const refuse = (status: number, code: string) =>
    answer(status, { success: false, error: { code, message: code } });
  auth.fetch = async (url, init) => {
    const route = String(url).split('/account/')[1] ?? '';
    const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
    const key = new Headers(init?.headers).get('x-agentage-actor-key');
    auth.calls.push({ route, body, key });
    const forced = route === 'actor-token' ? auth.next.shift() : undefined;
    if (forced === 'network') throw new TypeError('fetch failed');
    if (forced === 429)
      return answer(
        429,
        { success: false, error: { code: 'RATE_LIMITED' } },
        { 'retry-after': '42' }
      );
    if (forced) return refuse(forced, forced === 403 ? 'FORBIDDEN' : 'X');
    const granted = auth.grants.get(String(body['user'])) ?? [];
    if (route === 'actor-grant')
      return granted.length
        ? answer(200, { success: true, data: { granted: true, scopes: granted } })
        : refuse(403, 'consent_needed');
    const scope = `${ext}:${String(body['access'])}`;
    if (!granted.includes(scope)) return refuse(403, 'consent_needed');
    const token = await sign(String(body['user']), scope, String(body['run']));
    const data = { token, extension: ext, scopes: [scope], expiresAt: new Date().toISOString() };
    return answer(201, { success: true, data });
  };
  return auth;
};
