import { describe, expect, it } from 'vitest';
import { mergeTools } from './merge-tools.js';
import { isVisible, resolveCall, type Visibility } from './visibility.js';

const shown = (...hiddenTools: string[]) => ({ inMcp: true, hiddenTools });
const of = (extensions: unknown) => ({ extensions }) as Visibility;

describe('isVisible', () => {
  it('shows a tool of an extension that is on, except the hidden ones', () => {
    const visibility = of({ alpha: shown('alpha_y') });
    expect(isVisible(visibility, 'alpha', 'alpha_x')).toBe(true);
    expect(isVisible(visibility, 'alpha', 'alpha_y')).toBe(false);
  });

  it.each([
    ['an unknown extension', of({ beta: shown() })],
    ['an extension that is off', of({ alpha: { inMcp: false, hiddenTools: [] } })],
    ['no visibility', undefined],
    ['null', null as unknown as Visibility],
    ['no extensions', {} as Visibility],
    ['extensions null', of(null)],
    ['a null row', of({ alpha: null })],
    ['a row of true', of({ alpha: true })],
    ['inMcp as a string', of({ alpha: { inMcp: 'true', hiddenTools: [] } })],
    ['inMcp missing', of({ alpha: { hiddenTools: [] } })],
    ['hiddenTools missing', of({ alpha: { inMcp: true } })],
    ['hiddenTools as a string', of({ alpha: { inMcp: true, hiddenTools: 'alpha_y' } })],
    ['a hidden tool that is no string', of({ alpha: { inMcp: true, hiddenTools: [1] } })],
    ['an inherited row', of(Object.create({ alpha: shown() }))],
  ])('hides on doubt: %s', (_case, visibility) => {
    expect(isVisible(visibility, 'alpha', 'alpha_x')).toBe(false);
  });

  it('hides only the extension with the bad row', () => {
    const visibility = of({ alpha: null, beta: shown() });
    expect(isVisible(visibility, 'beta', 'beta_x')).toBe(true);
  });
});

describe('resolveCall', () => {
  const { owners } = mergeTools([
    { id: 'alpha', tools: [{ name: 'alpha_x' }, { name: 'alpha_y' }] },
    { id: 'beta', tools: [{ name: 'beta_x' }] },
  ]);
  const visibility = of({ alpha: shown('alpha_y'), constructor: shown() });

  it('gives the extension of a listed tool', () => {
    expect(resolveCall(owners, visibility, 'alpha_x')).toBe('alpha');
  });

  it.each(['alpha_y', 'beta_x', 'alpha_z', 'alpha', '', 'constructor', '__proto__'])(
    'gives nothing for %j',
    (name) => {
      expect(resolveCall(owners, visibility, name)).toBeUndefined();
    }
  );

  it('reads the owner from the map, never from the name', () => {
    const moved = new Map([['beta_x', 'alpha']]);
    expect(resolveCall(moved, visibility, 'beta_x')).toBe('alpha');
  });

  it('agrees with the list for every merged tool', () => {
    const listed = [...owners].filter(([name, id]) => isVisible(visibility, id, name));
    const callable = [...owners.keys()].filter((name) => resolveCall(owners, visibility, name));
    expect(callable).toEqual(listed.map(([name]) => name));
  });
});
