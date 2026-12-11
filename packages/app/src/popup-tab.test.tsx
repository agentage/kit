// @vitest-environment jsdom
import { act, useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { useAppShell } from './context.js';
import { PanelTab } from './panel-tab.js';
import { Popup } from './popup.js';
import { cleanup, click, mount } from './test-host.js';

afterEach(cleanup);

const Buttons = () => {
  const shell = useAppShell();
  return (
    <>
      <button onClick={() => shell.openPopup('rename')}>rename</button>
      <button onClick={() => shell.closePopup()}>close</button>
      <button onClick={() => shell.openTab('history', { key: 'a.md', title: 'A' })}>a</button>
      <button onClick={() => shell.openTab('history', { key: 'b.md' })}>b</button>
      <button onClick={() => shell.closeTab('history', 'a.md')}>close a</button>
      <button onClick={() => shell.closeTab('history')}>close all</button>
    </>
  );
};

const App = () => {
  const [on, setOn] = useState(true);
  return (
    <>
      <Buttons />
      <button onClick={() => setOn(false)}>unmount</button>
      {on && (
        <Popup id="rename" title="Rename note" size="sm">
          <input aria-label="Name" />
        </Popup>
      )}
      <PanelTab type="history" title="History">
        {(tab) => <p>versions of {tab.key}</p>}
      </PanelTab>
    </>
  );
};

const btn = (el: HTMLElement, text: string) =>
  [...el.querySelectorAll('button')].find((b) => b.textContent === text);

describe('Popup and PanelTab in TestHost', () => {
  it('openPopup shows the body in a labelled dialog; closePopup hides it', async () => {
    const { record, el } = await mount(<App />, { id: 'memory' });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    await click(btn(el, 'rename'));
    expect(record.popup).toBe('rename');
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog?.getAttribute('aria-label')).toBe('Rename note');
    expect(dialog?.querySelector('input[aria-label="Name"]')).not.toBeNull();
    await click(btn(el, 'close'));
    expect(record.popup).toBeNull();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it('an unmounted popup closes', async () => {
    const { record, el } = await mount(<App />, { id: 'memory' });
    await click(btn(el, 'rename'));
    await click(btn(el, 'unmount'));
    await act(async () => undefined);
    expect(record.popup).toBeNull();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it('one tab per type and key, each with its own body; closeTab with no key closes all', async () => {
    const { record, el } = await mount(<App />, { id: 'memory' });
    await click(btn(el, 'a'));
    await click(btn(el, 'b'));
    await click(btn(el, 'a'));
    expect(record.tabs).toEqual([
      { type: 'history', key: 'a.md', title: 'A' },
      { type: 'history', key: 'b.md', title: 'History' },
    ]);
    const bodies = [...document.querySelectorAll('[data-panel-tab="history"]')];
    expect(bodies.map((b) => b.textContent)).toEqual(['versions of a.md', 'versions of b.md']);
    await click(btn(el, 'close a'));
    expect(record.tabs.map((t) => t.key)).toEqual(['b.md']);
    await click(btn(el, 'close all'));
    expect(record.tabs).toEqual([]);
    expect(document.querySelector('[data-panel-tab]')).toBeNull();
  });
});

describe('PanelTab props', () => {
  it('details takes no title or icon; any other type needs a title', () => {
    const body = () => null;
    const ok = [
      <PanelTab key="d" type="details">
        {body}
      </PanelTab>,
      <PanelTab key="h" type="history" title="History">
        {body}
      </PanelTab>,
    ];
    // @ts-expect-error the shell names the details tab
    const titled = <PanelTab type="details" title="X" children={body} />;
    // @ts-expect-error a tab type of the app names itself
    const untitled = <PanelTab type="history" children={body} />;
    expect([...ok, titled, untitled]).toHaveLength(4);
  });
});
