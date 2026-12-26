import { describe, expect, it } from 'vitest';
import { hostEnvOf } from './host-env.js';

const mainUrl = (AGENTAGE_MAIN_URL?: string) => hostEnvOf({ AGENTAGE_MAIN_URL }).mainUrl;

describe('AGENTAGE_MAIN_URL', () => {
  it.each([
    ['http://probe:8080', 'http://probe:8080'],
    ['http://my-probe:80/', 'http://my-probe'],
    ['http://localhost:3000', 'http://localhost:3000'],
    ['http://127.0.0.1:3000', 'http://127.0.0.1:3000'],
    ['http://[::1]:3000', 'http://[::1]:3000'],
    ['', undefined],
    [undefined, undefined],
  ])('%s is %s', (value, origin) => {
    expect(mainUrl(value)).toBe(origin);
  });

  it.each([
    'https://probe:8080',
    'http://probe.example.com',
    'http://127.0.0.1.example.com',
    'http://10.0.0.5:8080',
    'http://169.254.169.254',
    'http://probe:8080/mcp',
    'http://probe:8080?a=1',
    'http://probe:8080#a',
    'http://user:hunter2@probe:8080',
    'probe:8080',
    'not a url',
  ])('refuses %s at the start and does not repeat it', (value) => {
    const message = 'AGENTAGE_MAIN_URL: not http://<service name or loopback>:<port> with no path';
    expect(() => mainUrl(value)).toThrow(new Error(message));
  });
});

it('AGENTAGE_WORKER_URL has the same rule, with its own name in the error', () => {
  const workerUrl = (AGENTAGE_WORKER_URL: string) => hostEnvOf({ AGENTAGE_WORKER_URL }).workerUrl;
  expect(workerUrl('http://probe-worker:8080')).toBe('http://probe-worker:8080');
  expect(() => workerUrl('https://probe.example.com')).toThrow('AGENTAGE_WORKER_URL: not http://');
});
