// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createView, type Discovery } from '@agentage/shell-core';
import { DOC, Probe, fakeHost } from '@agentage/shell-core/test-support';
import { ShellApp } from '../shell-app.js';
import { hostTitleOf } from './host-title.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
const flush = () => act(async () => new Promise((done) => setTimeout(done, 0)));
const titles = () => [...document.querySelectorAll('.htitle')].map((b) => b.textContent);

const start = async (doc: Discovery) => {
  const host = fakeHost(doc, { user: { id: 'u1' }, host: { kind: 'cloud' } });
  host.modules.set('/app/probe/app-1.js', Probe);
  history.replaceState(null, '', '/probe');
  const div = document.createElement('div');
  document.body.append(div);
  root = createRoot(div);
  await act(async () =>
    root?.render(<ShellApp deps={host.deps} version="0.1.0" view={createView('web')} />)
  );
  await flush();
  await flush();
};

beforeEach(() => {
  window.matchMedia = vi.fn().mockReturnValue({ matches: false }) as typeof window.matchMedia;
});
afterEach(() => {
  act(() => root?.unmount());
  document.body.innerHTML = '';
});

describe('hostTitleOf', () => {
  it('capitalizes the cloud host id', () => {
    expect(hostTitleOf({ host: 'admin', kind: 'cloud' })).toBe('Admin');
    expect(hostTitleOf({ host: 'platform', kind: 'cloud' })).toBe('Platform');
    expect(hostTitleOf({ host: 'lab' })).toBe('Lab');
  });

  it('gives none on the daemon and before the document is read', () => {
    expect(hostTitleOf({ host: 'local', kind: 'local' })).toBeNull();
    expect(hostTitleOf({ host: 'local' })).toBeNull();
    expect(hostTitleOf({ host: 'admin', kind: 'local' })).toBeNull();
    expect(hostTitleOf(null)).toBeNull();
  });
});

describe('the host title right of the logo', () => {
  it('shows the cloud host in the nav head and the phone top bar', async () => {
    await start({ ...structuredClone(DOC), host: 'admin', kind: 'cloud' });
    expect(titles()).toEqual(['Admin', 'Admin']);
    const head = document.querySelector('.lhost')!;
    expect(head.querySelector('.brand + .htitle')?.textContent).toBe('Admin');
    expect(document.querySelector('.mh .brand .htitle')?.textContent).toBe('Admin');
  });

  it('shows nothing on the daemon', async () => {
    await start({ ...structuredClone(DOC), kind: 'local' });
    expect(titles()).toEqual([]);
  });
});
