// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it } from 'vitest';
import type { Session, ShellDeps } from './host.types.js';
import { useSessionAccess, type SessionAccess } from './session-access.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const NEXT = encodeURIComponent(`${location.origin}/`);
const OUT: Session = { user: null, host: { kind: 'cloud' }, signIn: `/sign-in?next=${NEXT}` };
const deps = {} as ShellDeps;
const reload = async () => undefined;

describe('useSessionAccess', () => {
  it('signed out: the link follows the open page, the auth (so every adapter) stays', async () => {
    const seen: SessionAccess[] = [];
    const Probe = () => (seen.push(useSessionAccess(deps, OUT, reload)), null);
    const root = createRoot(document.body.appendChild(document.createElement('div')));
    history.replaceState(null, '', '/a/one');
    await act(async () => root.render(<Probe />));
    history.replaceState(null, '', '/a/two?q=x');
    await act(async () => root.render(<Probe />));
    const [first, last] = [seen[0]!, seen.at(-1)!];
    expect(first.auth).toBe(last.auth);
    expect(new URL(last.signIn!, location.href).searchParams.get('next')).toBe(
      `${location.origin}/a/two?q=x`
    );
    expect([last.state, last.kind, last.user, last.label]).toEqual(['out', 'cloud', null, null]);
    act(() => root.unmount());
  });
});
