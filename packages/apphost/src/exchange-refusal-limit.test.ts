import { describe, expect, it } from 'vitest';
import { createExchange } from './auth-exchange.js';
import { addressOf } from './cloud-credentials.js';
import { createAddressLimit, createBudget } from './exchange-budget.js';
import { exchangeAuth, ISSUER } from './test-support/exchange-auth.js';

const junk = (input: string) => (input.includes('junk') ? 401 : 201);
const code = (p: Promise<unknown>) =>
  p.then(
    () => 'ok',
    (e: { status?: number }) => String(e.status)
  );

const setup = (status = junk, clock = { now: 0 }) => {
  const auth = exchangeAuth(status);
  const budget = createBudget(3000, () => clock.now);
  const allow = createAddressLimit(30, () => clock.now);
  const ex = createExchange({ issuer: ISSUER, fetcher: auth.fetcher, allow, budget });
  return { auth, ex, clock };
};
const bearer = (value: string) => ({ authorization: `Bearer ${value}` });

describe('refusal budget never blocks a valid credential', () => {
  it('a victim behind the same address still gets a token after 5 refusals', async () => {
    const { ex } = setup();
    for (let i = 0; i < 5; i++) await ex.outcome(bearer(`junk${i}`), 'cloud', ['held'], 'nat');
    expect(await code(ex.outcome(bearer('valid.a.b'), 'cloud', ['held'], 'nat'))).toBe('ok');
  });

  it('a known credential passes at once; unknown ones get a trickle of 1 per 10 s', async () => {
    const { ex, auth, clock } = setup();
    await ex.outcome(bearer('known.a.b'), 'cloud', ['held'], 'other');
    ex.forget(bearer('known.a.b'));
    for (let i = 0; i < 5; i++) await ex.outcome(bearer(`junk${i}`), 'cloud', ['held'], 'nat');
    const before = auth.calls.length;
    expect(await code(ex.outcome(bearer('known.a.b'), 'cloud', ['held'], 'nat'))).toBe('ok');
    expect(await code(ex.outcome(bearer('junk6'), 'cloud', ['held'], 'nat'))).toBe('ok');
    expect(await code(ex.outcome(bearer('junk7'), 'cloud', ['held'], 'nat'))).toBe('429');
    expect(auth.calls.length).toBe(before + 2);
    clock.now += 10_000;
    expect(await code(ex.outcome(bearer('junk8'), 'cloud', ['held'], 'nat'))).toBe('ok');
  });

  it('parallel junk from one address costs 5 calls and one trickle', async () => {
    const { ex, auth } = setup();
    const all = Array.from({ length: 60 }, (_, i) =>
      code(ex.outcome(bearer(`junk${i}`), 'cloud', ['held'], 'nat'))
    );
    await Promise.all(all);
    expect(auth.calls.length).toBeLessThanOrEqual(6);
  });
});

describe('one cookie, one key', () => {
  it('quote and percent variants of one token make one call to auth', async () => {
    const { ex, auth } = setup();
    const name = '__Secure-better-auth.session_token';
    const variants = ['v1.sig', '"v1.sig"', 'v%31.sig', 'v%31.s%69g', ' v1.sig ', '"v%31.sig"'];
    for (const v of variants) await ex({ cookie: `${name}=${v}` }, 'cloud', 'read', 'a');
    expect(auth.calls).toHaveLength(1);
  });
});

describe('the address maps stay bounded and keep their counts', () => {
  it('filling the refusal map does not wipe an earlier address', () => {
    const budget = createBudget(1e6, () => 0);
    for (let i = 0; i < 5; i++) budget.asked('att', 'h')('refused');
    for (let i = 0; i < 4000; i++) budget.asked(`f${i}`, 'h')('refused');
    expect(budget.wait('att', 'new')).toBe(0);
    expect(budget.wait('att', 'new2')).toBeGreaterThan(0);
  });
});

describe('the client address', () => {
  const a = (ip: string) => addressOf({ headers: { 'x-forwarded-for': ip } });
  it.each([
    ['1.2.3.4', '1.2.3.4'],
    ['1.2.3.4:555', '1.2.3.4'],
    ['::ffff:1.2.3.4', '1.2.3.4'],
    ['[::ffff:1.2.3.4]:80', '1.2.3.4'],
    ['2001:db8:0:1::1', '2001:0db8:0000:0001::/64'],
    ['[2001:db8:0:1::1]:443', '2001:0db8:0000:0001::/64'],
    ['2001:DB8:0:1:aaaa::2', '2001:0db8:0000:0001::/64'],
    ['fe80::1%eth0', 'fe80:0000:0000:0000::/64'],
    ['::1', '0000:0000:0000:0000::/64'],
    ['garbage', 'garbage'],
  ])('%s', (input, bucket) => expect(a(input)).toBe(bucket));
  it('two hosts behind brackets do not share one bucket', () => {
    expect(a('[2001:db8:0:1::1]:443')).not.toBe(a('[2001:db8:0:2::1]:443'));
  });
});
