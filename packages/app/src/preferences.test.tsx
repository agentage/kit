// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { AppContext, type AppContextValue } from './index.js';
import { useAppPreferences, type AppPreferences } from './preferences.js';
import { createTestPreferences, TestHost } from './test-host.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

type View = { view: 'list' | 'grid'; size: number };
let root: Root | null = null;
// Renders a probe of the hook in `wrap`; the getter gives its latest value.
const render = async (wrap: (probe: React.ReactNode) => React.ReactNode) => {
  let seen: AppPreferences<View> | undefined;
  const Probe = () => {
    seen = useAppPreferences<View>();
    return null;
  };
  root = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () => root?.render(wrap(<Probe />)));
  return () => seen!;
};
afterEach(() => {
  act(() => root?.unmount());
  document.body.innerHTML = '';
});

describe('useAppPreferences', () => {
  it('gives the own document; an object sets keys, a function replaces it; readers render again', async () => {
    const prefs = createTestPreferences({ view: 'list', size: 2 });
    const got = await render((probe) => (
      <TestHost id="memory" prefs={prefs}>
        {probe}
      </TestHost>
    ));
    expect(got().data).toEqual({ view: 'list', size: 2 });
    expect(got().ready).toBe(true);
    await act(async () => void (await got().save({ view: 'grid' })));
    expect(got().data).toEqual({ view: 'grid', size: 2 });
    expect(prefs.document()).toEqual({ view: 'grid', size: 2 });
    await act(async () => void (await got().save((doc) => ({ size: (doc.size ?? 0) + 1 }))));
    expect(got().data).toEqual({ size: 3 });
  });

  it('a test host gives empty, ready preferences by default', async () => {
    const got = await render((probe) => <TestHost id="memory">{probe}</TestHost>);
    expect(got().data).toEqual({});
    expect(got().ready).toBe(true);
  });

  it('an older shell with no port: {} and not ready; save rejects', async () => {
    const value = { id: 'memory' } as unknown as AppContextValue;
    const got = await render((probe) => (
      <AppContext.Provider value={value}>{probe}</AppContext.Provider>
    ));
    expect(got().data).toEqual({});
    expect(got().ready).toBe(false);
    await expect(got().save({ view: 'grid' })).rejects.toThrow('no preferences');
  });
});
