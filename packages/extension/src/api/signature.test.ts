import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { verifySignature } from './signature.js';

const secret = "It's a Secret to Everybody";
const rawBody = Buffer.from('Hello, World!');
const signature = 'sha256=757107ea0eb2509fc211221cce984b8a37570b6d7586c22c46f4379c8b043e17';

describe('verifySignature', () => {
  it('accepts the GitHub documentation vector', () => {
    expect(verifySignature({ secret, rawBody, signature })).toBe(true);
    expect(verifySignature({ secret, rawBody: 'Hello, World!', signature })).toBe(true);
  });

  it('refuses a wrong signature, a changed byte and a wrong secret', () => {
    const wrong = `sha256=${'0'.repeat(64)}`;
    expect(verifySignature({ secret, rawBody, signature: wrong })).toBe(false);
    expect(verifySignature({ secret, rawBody: Buffer.from('Hello, World?'), signature })).toBe(
      false
    );
    expect(verifySignature({ secret: 'other', rawBody, signature })).toBe(false);
  });

  it('returns false, never throws, for a missing, short or malformed signature', () => {
    for (const bad of [undefined, '', 'sha256=', 'sha256=abcd', signature.slice(7), 'sha256=zz'])
      expect(verifySignature({ secret, rawBody, signature: bad })).toBe(false);
    expect(verifySignature({ secret, rawBody, signature: `${signature}00` })).toBe(false);
    expect(verifySignature({ secret: '', rawBody, signature })).toBe(false);
  });

  it('takes another prefix', () => {
    const hex = createHmac('sha256', 'k').update('x').digest('hex');
    expect(
      verifySignature({ secret: 'k', rawBody: 'x', signature: `v0=${hex}`, prefix: 'v0=' })
    ).toBe(true);
  });
});
