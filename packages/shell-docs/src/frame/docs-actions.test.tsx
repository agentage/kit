// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { DocsActions } from './docs-actions.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  document.body.innerHTML = '';
});

describe('DocsActions', () => {
  it('a pinned link is an anchor; a disabled one is a disabled button, not a live link', async () => {
    const el = document.body.appendChild(document.createElement('div'));
    root = createRoot(el);
    const item = { label: 'GitHub', icon: <i />, pinned: true, href: 'https://example.test/r' };
    await act(async () => root?.render(<DocsActions items={[item]} />));
    expect(el.querySelector('a[aria-label="GitHub"]')?.getAttribute('href')).toBe(item.href);
    await act(async () => root?.render(<DocsActions items={[{ ...item, disabled: true }]} />));
    expect(el.querySelector('a')).toBeNull();
    expect(el.querySelector('button[aria-label="GitHub"]')?.hasAttribute('disabled')).toBe(true);
  });
});
