// @vitest-environment jsdom
import type { ShellPort } from '@agentage/app';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import { createRegionHost } from '../frame/regions.js';
import { AppRoot } from './app-root.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

const root = (entry: string, onEnd: () => void) => (
  <AppRoot
    id="memory"
    title="Memory"
    entry={entry}
    App={() => null}
    host={{} as never}
    view={{} as never}
    shell={{} as ShellPort}
    route={{ path: '', query: {} }}
    store={{} as never}
    regions={createRegionHost()}
    onEnd={onEnd}
  />
);

describe('AppRoot', () => {
  it('ends the app (the shell clears what it set) on unmount and on a new build', async () => {
    const onEnd = vi.fn();
    const r = createRoot(document.createElement('div'));
    await act(async () => r.render(root('/app/memory/a.js', onEnd)));
    expect(onEnd).not.toHaveBeenCalled();
    await act(async () => r.render(root('/app/memory/b.js', onEnd)));
    expect(onEnd).toHaveBeenCalledTimes(1);
    act(() => r.unmount());
    expect(onEnd).toHaveBeenCalledTimes(2);
  });
});
