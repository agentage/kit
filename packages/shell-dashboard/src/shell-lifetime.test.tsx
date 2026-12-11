// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mountShell } from './test-support/mount-shell.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let shell = mountShell();
beforeEach(() => {
  shell = mountShell();
  localStorage.clear();
});
afterEach(() => shell.stop());

const open = () => shell.el().querySelector('.app')?.classList.contains('r-open');
const pop = (go: () => void) =>
  act(async () => {
    const popped = new Promise((done) => addEventListener('popstate', done, { once: true }));
    go();
    await popped;
  });
// What the probe app set or mounted, as the shell draws it.
const drawn = () => ({
  pages: !!shell.el().querySelector('.chead button.ttl'),
  actions: !!shell.el().querySelector('[data-api="setActions"] button'),
  nav: !!shell.el().querySelector('[data-region="nav"]')?.childNodes.length,
  bottom: !shell.el().querySelector<HTMLElement>('section.bottom')?.hidden,
  tab: !!shell.el().querySelector('#aside .tab[aria-selected="true"]'),
});

describe('the tab key', () => {
  it('a reload restores the tab once its type registers', async () => {
    await shell.start('/probe?tab=details');
    await shell.flush();
    expect(shell.el().querySelector('#aside .rtyped')?.textContent).toBe('probe details');
    expect(open()).toBe(true);
  });

  it('Back closes the tab it opened and Forward opens it again', async () => {
    await shell.start('/probe');
    await shell.click('Details');
    expect(location.search).toBe('?tab=details');
    await pop(() => history.back());
    expect(location.search).toBe('');
    expect(open()).toBe(false);
    await pop(() => history.forward());
    expect(location.search).toBe('?tab=details');
    expect(open()).toBe(true);
  });
});

describe('the lifetime of what an app sets', () => {
  it('the shell clears pages, actions, nav, bottom and tabs when the app unmounts', async () => {
    await shell.start('/probe');
    await shell.click('Details');
    expect(drawn()).toEqual({ pages: true, actions: true, nav: true, bottom: true, tab: true });
    await shell.click('Fixture');
    await shell.flush();
    expect(drawn()).toEqual({
      pages: false,
      actions: false,
      nav: false,
      bottom: false,
      tab: false,
    });
    await shell.click('Probe');
    await shell.flush();
    expect(drawn()).toMatchObject({ pages: true, actions: true, nav: true, bottom: true });
  });
});
