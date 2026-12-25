import { describe, expect, it } from 'vitest';
import { isVisible, type Visibility } from './visibility.js';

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
