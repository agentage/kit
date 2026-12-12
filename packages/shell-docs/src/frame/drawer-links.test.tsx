// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { DrawerLinks } from './drawer-links.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  document.body.innerHTML = '';
});

const render = async (items: Parameters<typeof DrawerLinks>[0]['items']) => {
  const el = document.body.appendChild(document.createElement('div'));
  root = createRoot(el);
  await act(async () => root?.render(<DrawerLinks items={items} />));
  return el;
};

describe('DrawerLinks', () => {
  it('draws each link action as a labeled row with its icon, and skips buttons and disabled links', async () => {
    const el = await render([
      { label: 'GitHub', icon: <i data-icon="gh" />, pinned: true, href: 'https://example.test/r' },
      { label: 'npm', icon: <i data-icon="npm" />, href: 'https://example.test/n' },
      { label: 'Off', href: 'https://example.test/o', disabled: true },
      { label: 'Copy', onSelect: () => undefined },
    ]);
    const rows = [...el.querySelectorAll('a')];
    expect(rows.map((a) => a.textContent)).toEqual(['GitHub', 'npm']);
    expect(rows.map((a) => a.getAttribute('href'))).toEqual([
      'https://example.test/r',
      'https://example.test/n',
    ]);
    expect(rows[0]?.querySelector('[data-icon="gh"]')).not.toBeNull();
    expect(el.querySelector('[aria-label="Links"]')).not.toBeNull();
  });

  it('draws nothing when no action is a link', async () => {
    const el = await render([{ label: 'Copy', onSelect: () => undefined }]);
    expect(el.innerHTML).toBe('');
  });
});
