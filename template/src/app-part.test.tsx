// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { createTestRecord, TestHost } from '@agentage/extension/app/test-host';
import App from './app/index.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
afterEach(() => {
  act(() => root?.unmount());
  document.body.innerHTML = '';
});

const mount = async (reply: (c: { path: string }) => unknown) => {
  const record = createTestRecord();
  const el = document.body.appendChild(document.createElement('div'));
  root = createRoot(el);
  await act(async () =>
    root?.render(
      <TestHost id="template" user={null} scopes={[]} record={record} reply={reply}>
        <App />
      </TestHost>
    )
  );
  const load = [...el.querySelectorAll('button')].find((b) => b.textContent === 'Load notes');
  await act(async () => load?.click());
  return { record, el };
};

describe('the app part', () => {
  it('Load notes calls the own api and lists the notes', async () => {
    const { record, el } = await mount(() => [{ id: 1, text: 'hi' }]);
    expect(record.calls[0]).toMatchObject({ id: 'template', path: '/notes' });
    expect([...el.querySelectorAll('li')].map((li) => li.textContent)).toEqual(['hi']);
  });

  it('a refused call shows its error code and does not reject', async () => {
    const { el } = await mount(() => {
      throw Object.assign(new Error('no'), { code: 'FORBIDDEN' });
    });
    expect(el.querySelector('p')?.textContent).toBe('FORBIDDEN');
  });
});
