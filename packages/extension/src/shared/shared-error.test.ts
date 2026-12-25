import { describe, expect, it } from 'vitest';
import { isSharedError, SharedError } from './shared-error.js';

// The class as a second copy of the kit defines it: the same shape, another identity.
class OtherSharedError extends Error {
  override readonly name = 'SharedError';
  constructor(readonly code: string) {
    super('from another copy');
  }
}

describe('isSharedError', () => {
  it.each([
    ['its own class', new SharedError('UNAVAILABLE', 'm')],
    ['the class of another copy', new OtherSharedError('UNAVAILABLE')],
    ['a plain object', { name: 'SharedError', code: 'UNAVAILABLE', message: 'm' }],
  ])('takes %s, with no code or with its code', (_what, err) => {
    expect(isSharedError(err)).toBe(true);
    expect(isSharedError(err, 'UNAVAILABLE')).toBe(true);
    expect(isSharedError(err, 'BUSY')).toBe(false);
  });

  it('is needed: instanceof is false for another copy', () => {
    expect(new OtherSharedError('BUSY')).not.toBeInstanceOf(SharedError);
  });

  it.each([
    ['another error with the same code', Object.assign(new Error('m'), { code: 'UNAVAILABLE' })],
    ['the name with no code', { name: 'SharedError' }],
    ['a text', 'SharedError'],
    ['null', null],
    ['undefined', undefined],
  ])('refuses %s', (_what, err) => {
    expect(isSharedError(err)).toBe(false);
  });
});
