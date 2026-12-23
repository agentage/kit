import { EventEmitter } from 'node:events';
import { type Request, type Response } from 'express';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { recordedLog } from '../test-support/http.js';
import { requestLine, SAMPLE_RATE } from './request-line.js';

const DISCOVERY = '/.well-known/agentage-extension.json';
const OPENAPI = '/api/probe/openapi.json';
const ITEMS = '/api/probe/items/:id';

afterEach(() => void vi.useRealTimers());

// mulberry32: the same numbers on every run.
const seeded = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
};

const logged = (random: () => number) => {
  const recorded = recordedLog();
  const handler = requestLine(recorded.log, () => undefined, random);
  const send = (path: string, status = 200, ms = 0) => {
    const req = { method: 'GET', originalUrl: path, path, route: { path } };
    const res = Object.assign(new EventEmitter(), {
      ...{ statusCode: status, locals: {}, getHeader: () => undefined },
    });
    handler(req as unknown as Request, res as unknown as Response, () => undefined);
    if (ms) vi.advanceTimersByTime(ms);
    res.emit('finish');
  };
  return { send, lines: recorded.lines };
};

describe('the sample of machine routes', () => {
  it('10 000 good reads leave about 10 rows, each with the rate', () => {
    const { send, lines } = logged(seeded(1));
    for (let i = 0; i < 10_000; i++) send(i % 2 ? DISCOVERY : OPENAPI);
    expect(lines).toHaveLength(9);
    expect(lines.every((line) => line['agentage.sample_rate'] === SAMPLE_RATE)).toBe(true);
  });

  it('a status of 400 or more and a slow read always leave a row, with no rate', () => {
    vi.useFakeTimers({ toFake: ['performance'] });
    const { send, lines } = logged(() => 0.999);
    send(DISCOVERY);
    send(DISCOVERY, 304);
    send(OPENAPI, 200, 1000);
    expect(lines).toEqual([]);
    send(DISCOVERY, 400);
    send(DISCOVERY, 500);
    send(OPENAPI, 200, 1001);
    expect(lines.map((line) => line['http.response.status_code'])).toEqual([400, 500, 200]);
    expect(lines.some((line) => 'agentage.sample_rate' in line)).toBe(false);
  });

  it('every other route always leaves a row, with no rate', () => {
    const { send, lines } = logged(() => 0.999);
    const others = [ITEMS, '/api/probe/openapi.json/x', '/api/probe/docs/openapi.json', '/mcp'];
    others.forEach((path) => send(path));
    expect(lines.map((line) => line['http.route'])).toEqual(others);
    expect(lines.some((line) => 'agentage.sample_rate' in line)).toBe(false);
  });
});
