import { hostKindOf } from '@agentage/app';
import { describe, expect, it, vi } from 'vitest';
import { adapterFor } from './host-adapter.js';
import type { SessionAccess } from './session-access.js';

const PROBE = { id: 'probe', version: '0.9.0' };
const ORIGIN = 'https://platform.next.agentage.io';
const USER = { id: 'u1', email: 'a@b.test' };
const auth = { signIn: vi.fn(), signOut: vi.fn(), expired: vi.fn(async () => undefined) };
const at = (kind: SessionAccess['kind']) => ({ kind, user: USER, auth });

describe('one adapter for each host kind (J.4.5 row 6)', () => {
  it('kind local: the daemon adapter, every verb of its own extension', () => {
    const host = adapterFor(PROBE, at('local'), vi.fn(), 'http://127.0.0.1:4243');
    expect([host?.kind, host?.url, host?.version]).toEqual([
      'local',
      'http://127.0.0.1:4243',
      '0.9.0',
    ]);
    expect(host?.scopes).toEqual(['probe:read', 'probe:write', 'probe:admin']);
  });

  it('kind hybrid: the local adapter, the kind stays hybrid', () => {
    const host = adapterFor(PROBE, at('hybrid'), vi.fn(), 'http://127.0.0.1:4243');
    expect(host?.kind).toBe('hybrid');
    expect(host?.scopes).toEqual(['probe:read', 'probe:write', 'probe:admin']);
  });

  it('kind cloud: the page origin, no scope hint, the session user and the shell auth', () => {
    const host = adapterFor(PROBE, at('cloud'), vi.fn(), ORIGIN);
    expect([host?.kind, host?.url, host?.version]).toEqual(['cloud', ORIGIN, '0.9.0']);
    expect(host?.scopes).toEqual([]);
    expect(host?.user).toEqual(USER);
    expect([host?.signIn, host?.signOut]).toEqual([auth.signIn, auth.signOut]);
  });

  it('kind cloud: same-origin /api/{id}{path}, bound to its app, no token in the page', async () => {
    const fetchImpl = vi.fn(async () => new Response('{}'));
    const host = adapterFor(PROBE, at('cloud'), fetchImpl, ORIGIN);
    await host?.request('fixture', '/echo?msg=hi', { headers: { 'X-Agentage-App': 'fixture' } });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    const headers = new Headers(init.headers);
    expect(url).toBe('/api/probe/echo?msg=hi');
    expect(headers.get('X-Agentage-App')).toBe('probe');
    expect(headers.has('Authorization')).toBe(false);
  });

  it('kind cloud: a path that leaves /api/{id}/ is refused before any fetch', async () => {
    const fetchImpl = vi.fn(async () => new Response('{}'));
    const host = adapterFor(PROBE, at('cloud'), fetchImpl, ORIGIN);
    await expect(host?.request('probe', '/../fixture/x', {})).rejects.toMatchObject({
      status: 403,
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('no kind (unknown or a failed read) gives no adapter: never local', () => {
    expect(adapterFor(PROBE, at(null), vi.fn(), ORIGIN)).toBeNull();
  });
});

describe('hostKindOf: the one parser of a host kind', () => {
  it('takes the three kinds; anything else is null', () => {
    expect(['cloud', 'local', 'hybrid'].map(hostKindOf)).toEqual(['cloud', 'local', 'hybrid']);
    for (const v of ['desktop', 'mainframe', 'Local', '', null, undefined, 1, {}])
      expect(hostKindOf(v), String(v)).toBeNull();
  });
});
