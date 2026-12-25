import { describe, expect, it } from 'vitest';
import { type ExtensionPackage } from '@agentage/extension/internal';
import { assertSecrets, redact } from './start-checks.js';

describe('redact', () => {
  it('hides each value of 4 or more characters, the longest first; shorter ones stay', () => {
    const secrets = { a: 'abcd', b: 'abcdefgh', c: 'xyz' };
    expect(redact('abcdefgh then abcd then xyz', secrets)).toBe('*** then *** then xyz');
  });
});

describe('assertSecrets', () => {
  const pkg = (optional?: string[]) =>
    ({
      agentage: { id: 'notes', parts: { api: true }, secrets: ['smtp-pass'] },
      agentageOptionalSecrets: optional,
    }) as unknown as ExtensionPackage;

  it('stops on a declared secret with no value, not on an optional one', () => {
    expect(() => assertSecrets(pkg(), {})).toThrow('needs secret smtp-pass');
    expect(() => assertSecrets(pkg(['smtp-pass']), {})).not.toThrow();
  });
});
