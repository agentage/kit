// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, mount } from '@agentage/extension/app/test-host';
import App from './app/index.js';

afterEach(cleanup);

describe('the app part', () => {
  it('shows its title and an empty state', async () => {
    const { el } = await mount(<App />, { id: 'template', reply: () => null });
    expect(el.querySelector('h1')?.textContent).toBe('template');
    expect(el.textContent).toContain('Nothing here yet');
  });
});
