// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import {
  cleanup,
  click,
  mount,
  pick,
  type,
  type TestCall,
} from '@agentage/extension/app/test-host';
import App from './app/index.js';

afterEach(cleanup);

const add = (el: Element) =>
  [...el.querySelectorAll('button')].find((b) => b.textContent === 'Add');
const texts = (el: Element) => [...el.querySelectorAll('li')].map((li) => li.textContent);
const input = (el: Element) => el.querySelector('input') as HTMLInputElement;
const refuse = (message: string) => () => {
  throw new Error(message);
};

describe('the app part', () => {
  it('loads the notes of the caller and lists them', async () => {
    const { record, el } = await mount(<App />, { reply: () => [{ id: 1, text: 'hi' }] });
    expect(record.calls[0]).toMatchObject({ path: '/notes?limit=20' });
    expect(texts(el)).toEqual(['hi']);
  });

  it('shows an empty state when there are no notes', async () => {
    const { el } = await mount(<App />, { reply: () => [] });
    expect(el.textContent).toContain('No notes yet');
  });

  it('shows the error when the load fails', async () => {
    const { el } = await mount(<App />, { reply: refuse('The api is down') });
    expect(el.querySelector('[role="alert"]')?.textContent).toContain('The api is down');
    expect(el.textContent).not.toContain('No notes yet');
  });

  it('adds a note with a POST, lists it first and clears the input', async () => {
    const reply = (call: TestCall) =>
      call.method === 'POST' ? { id: 2, text: 'new' } : [{ id: 1, text: 'old' }];
    const { record, el } = await mount(<App />, { reply });
    await type(input(el), 'new');
    await click(add(el));
    expect(record.calls[1]).toMatchObject({
      method: 'POST',
      path: '/notes',
      headers: { 'content-type': 'application/json' },
      body: { text: 'new' },
    });
    expect(texts(el)).toEqual(['new', 'old']);
    expect(input(el).value).toBe('');
  });

  it('shows the validation error of the api and keeps the text', async () => {
    const reply = (call: TestCall) => (call.method === 'POST' ? refuse('text: too small')() : []);
    const { el } = await mount(<App />, { reply });
    await type(input(el), '');
    await click(add(el));
    expect(el.textContent).toContain('text: too small');
    expect(texts(el)).toEqual([]);
    expect(input(el).value).toBe('');
  });

  it('loads again with the limit that the Select picks', async () => {
    const { record, el } = await mount(<App />, { reply: () => [] });
    await pick(el.querySelector('[role="combobox"]'), 'Show 5');
    expect(record.calls.map((c) => c.path)).toEqual(['/notes?limit=20', '/notes?limit=5']);
  });
});
