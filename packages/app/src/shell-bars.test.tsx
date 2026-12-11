// @vitest-environment jsdom
import { act, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it } from 'vitest';
import { useAppShell } from './context.js';
import { Region } from './region.js';
import { createTestRecord, TestHost } from './test-host.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

describe('setPages, setActions and the bottom Region', () => {
  it('reach the shell through useAppShell; the bottom Region names its bar', async () => {
    const record = createTestRecord();
    let hide = () => undefined as void;
    const App = () => {
      const { setPages, setActions } = useAppShell();
      const [bottom, setBottom] = useState(true);
      hide = () => setBottom(false);
      useEffect(() => {
        setPages([{ title: 'Files', path: '' }]);
        setActions([{ label: 'Copy path', onSelect: () => undefined, pinned: true }]);
      });
      return bottom ? (
        <Region name="bottom" title="Activity" count={2}>
          <p>a line</p>
        </Region>
      ) : null;
    };
    const root = createRoot(document.createElement('div'));
    await act(async () =>
      root.render(
        <TestHost id="memory" record={record}>
          <App />
        </TestHost>
      )
    );
    expect(record.pageLinks).toEqual([{ title: 'Files', path: '' }]);
    expect(record.actions?.map((m) => [m.label, m.pinned])).toEqual([['Copy path', true]]);
    expect(record.bottom).toEqual({ title: 'Activity', count: 2 });
    await act(async () => hide());
    expect(record.bottom).toBeNull();
    act(() => root.unmount());
  });
});
