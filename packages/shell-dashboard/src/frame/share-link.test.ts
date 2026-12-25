// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { shareLink } from './share-link.js';

const clipboard = (value: unknown) =>
  Object.defineProperty(navigator, 'clipboard', { value, configurable: true });
const FAILED = { text: 'The link was not copied', kind: 'error' };

afterEach(() => clipboard(undefined));

describe('shareLink', () => {
  it('copies the page URL and says so', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    const notify = vi.fn();
    clipboard({ writeText });
    await shareLink(notify);
    expect(writeText).toHaveBeenCalledWith(location.href);
    expect(notify).toHaveBeenCalledWith({ text: 'Link copied', kind: 'ok' });
  });

  it.each([
    ['a refused write', { writeText: () => Promise.reject(new Error('denied')) }],
    ['no clipboard', undefined],
  ])('%s says the link was not copied', async (_, value) => {
    const notify = vi.fn();
    clipboard(value);
    await shareLink(notify);
    expect(notify).toHaveBeenCalledExactlyOnceWith(FAILED);
  });
});
