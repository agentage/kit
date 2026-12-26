import { request } from 'node:http';
import { request as requestTls } from 'node:https';
import { describe, expect, it } from 'vitest';
import { targetOf } from './target-of.js';

describe('targetOf: the transport of an address', () => {
  it.each([
    ['http://127.0.0.1:4100', request, '127.0.0.1', 4100, ''],
    ['http://svc:80', request, 'svc', 80, 'svc'],
    ['https://svc.example', requestTls, 'svc.example', 443, 'svc.example'],
    ['https://svc.example:8443', requestTls, 'svc.example', 8443, 'svc.example'],
    ['https://10.0.0.5', requestTls, '10.0.0.5', 443, ''],
    ['http://[::1]:4100', request, '::1', 4100, ''],
  ])('%s', (address, send, host, port, servername) => {
    expect(targetOf(address)).toEqual({ send, host, port, servername });
  });
});
