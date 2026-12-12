import { afterEach, describe, expect, it, vi } from 'vitest';
import { runAction } from './run-action.js';
import { sameActions } from './same.js';

afterEach(() => vi.unstubAllGlobals());

describe('runAction', () => {
  it('runs onSelect, else follows the link', () => {
    const assign = vi.fn();
    vi.stubGlobal('location', { assign });
    const onSelect = vi.fn();
    runAction({ label: 'A', onSelect, href: 'https://x.test/' });
    expect(onSelect).toHaveBeenCalledOnce();
    expect(assign).not.toHaveBeenCalled();
    runAction({ label: 'B', href: 'https://x.test/b' });
    expect(assign).toHaveBeenCalledWith('https://x.test/b');
    runAction(undefined);
    expect(assign).toHaveBeenCalledOnce();
  });
});

describe('sameActions', () => {
  it('a changed link is a change, the same link is not', () => {
    const a = [{ label: 'A', href: 'https://x.test/1' }];
    expect(sameActions(a, [{ label: 'A', href: 'https://x.test/1' }])).toBe(true);
    expect(sameActions(a, [{ label: 'A', href: 'https://x.test/2' }])).toBe(false);
  });
});
