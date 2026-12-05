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

const click = (node?: Element) => act(async () => (node as HTMLElement).click());
const button = (el: Element, label: string) =>
  [...el.querySelectorAll('button')].find((b) => b.textContent === label);
const texts = (el: Element) => [...el.querySelectorAll('li')].map((li) => li.textContent);

const type = async (el: Element, value: string) => {
  const input = el.querySelector('input') as HTMLInputElement;
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  await act(async () => {
    set?.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  return input;
};

const refuse = (message: string) => () => {
  throw new Error(message);
};

describe('the app part', () => {
  it('loads the notes of the caller and lists them', async () => {
    const { record, el } = await mount(() => [{ id: 1, text: 'hi' }]);
    expect(record.calls[0]).toMatchObject({ id: 'template', path: '/notes?limit=20' });
    expect(texts(el)).toEqual(['hi']);
  });

  it('shows an empty state when there are no notes', async () => {
    const { el } = await mount(() => []);
    expect(el.textContent).toContain('No notes yet');
  });

  it('shows the error when the load fails', async () => {
    const { el } = await mount(refuse('The api is down'));
    expect(el.querySelector('[role="alert"]')?.textContent).toContain('The api is down');
    expect(el.textContent).not.toContain('No notes yet');
  });

  it('adds a note with a POST, lists it first and clears the input', async () => {
    const reply = (call: TestCall) =>
      call.method === 'POST' ? { id: 2, text: 'new' } : [{ id: 1, text: 'old' }];
    const { record, el } = await mount(reply);
    const input = await type(el, 'new');
    await click(button(el, 'Add'));
    expect(record.calls[1]).toMatchObject({
      method: 'POST',
      path: '/notes',
      headers: { 'content-type': 'application/json' },
      body: { text: 'new' },
    });
    expect(texts(el)).toEqual(['new', 'old']);
    expect(input.value).toBe('');
  });

  it('shows the validation error of the api and keeps the text', async () => {
    const reply = (call: TestCall) => (call.method === 'POST' ? refuse('text: too small')() : []);
    const { el } = await mount(reply);
    const input = await type(el, '');
    await click(button(el, 'Add'));
    expect(el.textContent).toContain('text: too small');
    expect(texts(el)).toEqual([]);
    expect(input.value).toBe('');
  });

  it('loads again with the limit that the Select picks', async () => {
    const { record, el } = await mount(() => []);
    await click(el.querySelector('button[role="combobox"]') ?? undefined);
    const options = [...document.querySelectorAll('[role="option"]')];
    await click(options.find((o) => o.textContent?.includes('Show 5')));
    expect(record.calls.map((c) => c.path)).toEqual(['/notes?limit=20', '/notes?limit=5']);
  });
});
