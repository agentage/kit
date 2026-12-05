// @vitest-environment jsdom
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { useAppHost } from './index.js';
import { cleanup, click, mount, pick, type } from './test-host.js';

afterEach(cleanup);

const Notes = () => {
  const { api } = useAppHost();
  const [text, setText] = useState('');
  const [limit, setLimit] = useState('20');
  const [open, setOpen] = useState(false);
  return (
    <div>
      <input value={text} onChange={(e) => setText(e.target.value)} />
      <button
        onClick={() =>
          void api('/notes', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ text }),
          })
        }
      >
        Add
      </button>
      <button
        role="combobox"
        aria-expanded={open}
        aria-controls="limits"
        onClick={() => setOpen(true)}
      >
        {limit}
      </button>
      {open && (
        <div role="listbox" id="limits">
          {['Show 5', 'Show 20'].map((label) => (
            <div
              key={label}
              role="option"
              aria-selected={limit === label}
              tabIndex={0}
              onKeyDown={() => undefined}
              onClick={() => setLimit(label)}
            >
              {label}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

describe('the app test helpers', () => {
  it('mount renders the app and records its api calls with the given reply', async () => {
    const App = () => <p>{String(useAppHost().id)}</p>;
    const { el, record } = await mount(<App />, { id: 'notes' });
    expect(el.textContent).toBe('notes');
    expect(record.calls).toEqual([]);
  });

  it('type sets the input value and click presses a button', async () => {
    const { el, record } = await mount(<Notes />, { reply: () => ({ id: 1 }) });
    await type(el.querySelector('input'), 'hello');
    await click(el.querySelector('button'));
    expect(record.calls).toMatchObject([
      { method: 'POST', path: '/notes', body: { text: 'hello' } },
    ]);
  });

  it('pick opens a Select by its trigger and chooses the option', async () => {
    const { el } = await mount(<Notes />);
    const trigger = el.querySelector('[role="combobox"]');
    await pick(trigger, 'Show 5');
    expect(trigger?.textContent).toBe('Show 5');
  });

  it('click and type name the missing element', async () => {
    await expect(click(null)).rejects.toThrow('click: no such element');
    await expect(type(undefined, 'x')).rejects.toThrow('type: no such element');
  });

  it('cleanup removes what mount rendered', async () => {
    await mount(<p>hi</p>);
    cleanup();
    expect(document.body.innerHTML).toBe('');
  });
});
