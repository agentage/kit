import express from 'express';
import { type Server } from 'node:http';
import { type AddressInfo } from 'node:net';
import { sizeOf } from '@agentage/extension/internal';
import { afterAll, describe, expect, it } from 'vitest';
import { type DataFile } from './data-file.js';
import { inFlight, jsonBody } from './limits.js';
import { pgAnswer } from './pg-route.js';
import { type PgDatabases } from './pg-databases.js';
import { type ReplyGate } from './reply-gate.js';
import { DATA_FILE } from './test-support/fixture.js';

const ROWS = [{ body: 'x'.repeat(1000) }];
const postgres = { call: async () => ROWS } as unknown as PgDatabases;
const log = { info: () => undefined } as never;

let server: Server;
afterAll(() => void server?.close());

const counted = { settled: false };

const start = async (replies: ReplyGate): Promise<string> => {
  counted.settled = false;
  const app = express();
  app.use((_req, res, next) => {
    res.locals['dataCaller'] = { service: 'notes', ext: 'notes', kind: 'service' };
    res.locals['dataDoor'] = { kind: 'user', sub: 'user-a', verb: 'write' };
    res.locals['dataUser'] = { sub: 'user-a', verb: 'write' };
    next();
  });
  const track = (_sub: string, work: () => Promise<unknown>) =>
    work().finally(() => void (counted.settled = true));
  const deleting = { track } as never;
  const answer = pgAnswer({
    file: DATA_FILE as unknown as DataFile,
    postgres,
    audit: { write: async () => undefined } as never,
    log,
    deleting,
    replies,
  });
  app.post('/v1/db/:name/sql', inFlight(), ...jsonBody, answer);
  server = app.listen(0, '127.0.0.1');
  await new Promise((go) => server.once('listening', go));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1/db/pg/sql`;
};

describe('the reply of a postgres call', () => {
  it('waits for the reply gate, like a sqlite reply', async () => {
    let free = () => undefined as void;
    const asked: number[] = [];
    const gate: ReplyGate = (bytes) =>
      new Promise((go) => {
        asked.push(bytes);
        free = () => go(() => undefined);
      });
    const url = await start(gate);
    const post = fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ op: 'all', sql: 'select body from notes' }),
    });
    const early = await Promise.race([post, new Promise((go) => setTimeout(go, 300, 'waiting'))]);
    expect(early).toBe('waiting');
    expect(asked).toEqual([sizeOf(ROWS)]);
    // The count of the user ends before the reply waits: a delete never waits on other replies.
    expect(counted.settled).toBe(true);
    free();
    const res = await post;
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toMatchObject({ data: ROWS });
  });
});
