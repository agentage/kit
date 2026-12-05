// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it } from 'vitest';
import { createTestRecord, TestHost } from '@agentage/extension/app/test-host';
import App from './app/index.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('the app part', () => {
  it('shows its title and an empty state', async () => {
    const el = document.body.appendChild(document.createElement('div'));
    const root = createRoot(el);
    await act(async () =>
      root.render(
        <TestHost id="template" record={createTestRecord()} reply={() => null}>
          <App />
        </TestHost>
      )
    );
    expect(el.querySelector('h1')?.textContent).toBe('template');
    expect(el.textContent).toContain('Nothing here yet');
    act(() => root.unmount());
  });
});
