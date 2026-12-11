import { describe, expect, it, vi } from 'vitest';
import { appUserOf, oneReadPerBurst } from './session-access.js';
import { returnHere } from './safe-sign-in.js';

const PAGE = 'https://platform.agentage.io/memory/notes?tab=details';

describe('one session read per burst of 401s', () => {
  it('joins the running read, then reads nothing for the quiet time', async () => {
    let now = 0;
    const read = vi.fn(async () => undefined);
    const expired = oneReadPerBurst(read, 10_000, () => now);
    await Promise.all([expired(), expired(), expired()]);
    now = 9_000;
    await expired();
    expect(read).toHaveBeenCalledTimes(1);
    now = 20_000;
    await expired();
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('a failed read still opens the door again after the quiet time', async () => {
    let now = 0;
    const read = vi.fn(async () => Promise.reject(new Error('down')));
    const expired = oneReadPerBurst(read, 1_000, () => now);
    await expect(expired()).rejects.toThrow('down');
    now = 2_000;
    await expect(expired()).rejects.toThrow('down');
    expect(read).toHaveBeenCalledTimes(2);
  });
});

describe('the sign-in link returns to this page', () => {
  it('sets an auth `next` on this origin to the open page', () => {
    const link = `https://auth.agentage.io/sign-in?next=${encodeURIComponent('https://platform.agentage.io/')}`;
    expect(new URL(returnHere(link, PAGE)).searchParams.get('next')).toBe(PAGE);
  });

  it('keeps a same-origin path a path', () => {
    const link = `/?scenario=full&next=${encodeURIComponent('https://platform.agentage.io/')}`;
    expect(returnHere(link, PAGE)).toBe(`/?scenario=full&next=${encodeURIComponent(PAGE)}`);
  });

  it('leaves a link with no `next`, or a `next` on another origin, as it is', () => {
    const other = `https://auth.agentage.io/sign-in?next=${encodeURIComponent('https://evil.test/')}`;
    for (const link of ['/shell/sign-in', other, 'https://auth.agentage.io/sign-in?next=bad'])
      expect(returnHere(link, PAGE)).toBe(link);
  });
});

describe('appUserOf', () => {
  it('keeps the given fields; signed out is null', () => {
    expect(appUserOf({ id: 'u', email: 'e', name: 'N' })).toEqual({
      id: 'u',
      email: 'e',
      name: 'N',
    });
    expect(appUserOf({ id: 'u_alice' })).toEqual({ id: 'u_alice' });
    expect(appUserOf(null)).toBeNull();
  });
});
