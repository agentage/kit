import { createLogger, type Fields, type Logger, type LoggerOptions } from '@agentage/logs';
import { requestScope } from '../agcid/current.js';

export type LogFields = Fields;

// The @agentage/logs logger: info and warn are log rows, the rest one row per unit of work.
export type Log = Logger;

// Never throws: a value with no printable form (a null-prototype object) reads [unprintable].
export const messageOf = (error: unknown): string => {
  try {
    return error instanceof Error ? String(error.message) : String(error);
  } catch {
    return '[unprintable]';
  }
};

// A refused dual-stack connect has an empty message; a URL in a message may hold a password.
export const reasonOf = (error: unknown): string => {
  const { code, errors, cause } = Object(error) as {
    code?: unknown;
    errors?: unknown[];
    cause?: unknown;
  };
  const inner = messageOf(errors?.[0] ?? cause ?? '');
  const text = messageOf(error) || [code, inner].filter(Boolean).join(': ');
  return text.replace(/[a-z][a-z0-9+.-]*:\/\/\S+/gi, '[url]').slice(0, 120);
};

export const createLog = (
  tags: Pick<LoggerOptions, 'extension' | 'part' | 'version' | 'base'>,
  write?: LoggerOptions['write']
): Log => createLogger({ ...tags, context: () => requestScope.getStore(), write });
