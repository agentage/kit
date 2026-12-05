import { describe, expect, it } from 'vitest';
import { createExchange } from './auth-exchange.js';
import { createCloudSession } from './cloud-session.js';
import { exchangeAuth, ISSUER, jwtOf } from './test-support/exchange-auth.js';

const OWN = 'https://h.agentage.io';
const PAT = { authorization: `Bearer aga_${jwtOf({ jti: `tok_${'a'.repeat(20)}` })}` };

describe('exchange-all cache (EARLY_MS 120 s, D12b)', () => {
  it('a token is reused only while 120 s or more are left, so a handler keeps at least 90 s', async () => {
    let clock = 0;
    const { calls, fetcher, state } = exchangeAuth();
    state.expiresAt = new Date(300_000).toISOString();
    const options = { issuer: ISSUER, fetcher, now: () => clock, earlyMs: 120_000 };
    const exchange = createExchange(options);
    await exchange.outcome(PAT, 'ext', 'held');
    clock = 179_999;
    await exchange.outcome(PAT, 'ext', 'held');
    clock = 180_000;
    await exchange.outcome(PAT, 'ext', 'held');
    expect(calls).toHaveLength(2);
  });

  it('held sends no access; a refusal says 401 (null) or 403 (false); each mint is logged by kind', async () => {
    const minted: string[] = [];
    const auth = exchangeAuth((input) =>
      input.includes('bad') ? 401 : input.includes('ro') ? 403 : 201
    );
    const exchange = createExchange({
      issuer: ISSUER,
      fetcher: auth.fetcher,
      minted: (_token, id, input) => minted.push(`${input}:${id}`),
    });
    await exchange.outcome(PAT, 'ext', 'held', '', 'pat');
    expect(auth.calls[0]!.body).toEqual({ extension: 'ext' });
    expect(await exchange.outcome({ authorization: 'Bearer bad' }, 'ext', 'held')).toBeNull();
    expect(await exchange.outcome({ authorization: 'Bearer ro' }, 'ext', 'held')).toBe(false);
    expect(minted).toEqual(['pat:ext']);
  });

  it('a host with no sign-in drops a cookie as today but refuses a sent bearer', async () => {
    const swap = createCloudSession({ own: OWN, exchangeAll: true }).swap!;
    const cookie = { headers: { cookie: 'better-auth.session_token=s1' } };
    expect(await swap(cookie, { id: 'ext', part: 'api' })).toEqual({});
    await expect(swap({ headers: PAT }, { id: 'ext', part: 'mcp' })).rejects.toMatchObject({
      status: 401,
    });
  });
});
