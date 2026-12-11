// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPanelTabs } from './panel-tabs.js';
import { createPopups } from './popups.js';

const spec = (title = 'Rename') => ({ title, size: 'sm' as const, onClose: vi.fn() });
const tick = () => new Promise<void>((r) => queueMicrotask(r));

afterEach(() => vi.restoreAllMocks());

describe('popups', () => {
  it('keeps one popup open: opening another closes the first and calls its onClose', () => {
    const p = createPopups();
    const a = spec('A');
    p.register('memory:a', a);
    p.register('memory:b', spec('B'));
    p.open('memory:a');
    p.open('memory:b');
    expect(p.current()).toBe('memory:b');
    expect(a.onClose).toHaveBeenCalledTimes(1);
    p.open('shell:palette');
    expect(p.current()).toBe('shell:palette');
  });

  it('gives the body node only to the open popup', () => {
    const p = createPopups();
    p.register('memory:a', spec());
    const node = document.createElement('div');
    p.setNode(node);
    expect(p.node('memory:a')).toBeNull();
    p.open('memory:a');
    expect(p.node('memory:a')).toBe(node);
    expect(p.node('memory:b')).toBeNull();
  });

  it('an unknown id is a no-op with a warning', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const p = createPopups();
    p.open('memory:nope');
    expect(p.current()).toBeNull();
    expect(warn).toHaveBeenCalledOnce();
  });

  it('a close with a key closes only that popup', () => {
    const p = createPopups();
    p.register('memory:a', spec());
    p.open('shell:settings');
    p.close('shell:palette');
    expect(p.current()).toBe('shell:settings');
    p.close('shell:settings');
    expect(p.current()).toBeNull();
  });

  it('closes on unmount, but not when the popup registers again in the same task', async () => {
    const p = createPopups();
    const off = p.register('memory:a', spec());
    p.open('memory:a');
    off();
    p.register('memory:a', spec('Renamed'));
    await tick();
    expect(p.current()).toBe('memory:a');
    expect(p.spec('memory:a')?.title).toBe('Renamed');
    const gone = spec();
    p.register('memory:b', gone);
    p.open('memory:b');
    p.register('memory:b', gone)();
    await tick();
    expect(p.current()).toBeNull();
    expect(gone.onClose).not.toHaveBeenCalled();
  });
});

describe('panel tabs', () => {
  it('opens a registered type through the bound strip with the default key and title', () => {
    const t = createPanelTabs();
    const open = vi.fn();
    t.bind({ open, close: vi.fn() });
    t.register('memory:history', { title: 'History' });
    t.openTab('memory', 'history');
    t.openTab('memory', 'history', { key: 'a.md', title: 'History: a' });
    expect(open.mock.calls.map((c) => c[0])).toEqual([
      { app: 'memory', type: 'history', key: '', title: 'History' },
      { app: 'memory', type: 'history', key: 'a.md', title: 'History: a' },
    ]);
  });

  it('warns on a type that is not mounted; the types snapshot follows register', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const t = createPanelTabs();
    const open = vi.fn();
    t.bind({ open, close: vi.fn() });
    const off = t.register('memory:history', { title: 'History' });
    const before = t.types();
    off();
    expect(t.types()).not.toBe(before);
    t.openTab('memory', 'history');
    expect(open).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledOnce();
  });

  it('gives each open tab its own node, stable between reads', () => {
    const t = createPanelTabs();
    const a = { app: 'memory', type: 'history', key: 'a.md', title: 'A' };
    const b = { ...a, key: 'b.md', title: 'B' };
    const [na, nb] = [document.createElement('div'), document.createElement('div')];
    t.ref(a)(na);
    t.ref(b)(nb);
    const list = t.nodes('memory:history');
    expect(list.map((n) => [n.key, n.node])).toEqual([
      ['a.md', na],
      ['b.md', nb],
    ]);
    expect(t.nodes('memory:history')).toBe(list);
    t.ref(a)(null);
    expect(t.nodes('memory:history').map((n) => n.key)).toEqual(['b.md']);
  });

  it('a tab opened again under the same key shows its new title', async () => {
    const t = createPanelTabs();
    const a = { app: 'memory', type: 'history', key: 'a.md', title: 'History: a' };
    const el = document.createElement('div');
    t.ref(a)(el);
    t.ref(a)(null);
    t.ref({ ...a, title: 'History: renamed' })(el);
    expect(t.nodes('memory:history').map((n) => n.title)).toEqual(['History: renamed']);
    const set = t.ref({ ...a, title: 'History: again' });
    expect(t.ref({ ...a, title: 'History: again' })).toBe(set);
    await Promise.resolve();
    expect(t.nodes('memory:history').map((n) => n.title)).toEqual(['History: again']);
  });

  it('a detach and attach of the same setter keeps the tab (StrictMode)', () => {
    const t = createPanelTabs();
    const a = { app: 'memory', type: 'history', key: 'a.md', title: 'A' };
    const el = document.createElement('div');
    const set = t.ref(a);
    set(el);
    set(null);
    set(el);
    expect(t.ref(a)).toBe(set);
    expect(t.nodes('memory:history').map((n) => n.node)).toEqual([el]);
  });
});
