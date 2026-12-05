// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { createTestRecord, TestHost, type TestCall } from '@agentage/extension/app/test-host';
import App from './app/index.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
afterEach(() => {
  act(() => root?.unmount());
  document.body.innerHTML = '';
});

const mount = async (reply: (call: TestCall) => unknown) => {
  const record = createTestRecord();
  const el = document.body.appendChild(document.createElement('div'));
  root = createRoot(el);
  await act(async () =>
    root?.render(
      <TestHost id="template" record={record} reply={reply}>
        <App />
      </TestHost>
    )
  );
  return { record, el };
};

describe('the app part', () => {
  it('shows its title and an empty state', async () => {
    const { el } = await mount(() => null);
    expect(el.querySelector('h1')?.textContent).toBe('template');
    expect(el.textContent).toContain('Nothing here yet');
  });
});
