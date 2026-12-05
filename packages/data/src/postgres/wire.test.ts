import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { livePg, pgFixture, type PgFixture } from '../test-support/postgres.js';
import { messageSplitter } from './wire.js';

const live = livePg(3);
let fx: PgFixture;
const message = (bodyBytes: number) => {
  const m = Buffer.alloc(5 + bodyBytes);
  m.writeUInt32BE(4 + bodyBytes, 1);
  return m;
};
const codeOf = (p: Promise<unknown>) =>
  p.then(
    () => 'none',
    (e: { code?: string }) => e.code
  );
const all = (sql: string) => fx.pools.runCall(fx.target, 'usr_a', 'read', { op: 'all', sql });
// The highest RSS while fn runs, over the RSS before it, in MiB.
const peakOver = async (fn: () => Promise<unknown>) => {
  const before = process.memoryUsage().rss;
  let peak = before;
  const sample = setInterval(() => (peak = Math.max(peak, process.memoryUsage().rss)), 2);
  await fn().finally(() => clearInterval(sample));
  return (peak - before) / 2 ** 20;
};

describe('the message splitter', () => {
  it('reads headers split across chunks; true only for a message past the limit', () => {
    const stream = Buffer.concat([message(0), message(10), message(3)]);
    const fits = messageSplitter(10);
    for (let i = 0; i < stream.length; i++) expect(fits(stream.subarray(i, i + 1))).toBe(false);
    const over = messageSplitter(10);
    expect(over(Buffer.concat([message(3), message(11).subarray(0, 3)]))).toBe(false);
    expect(over(message(11).subarray(3, 5))).toBe(true);
  });
});

describe.runIf(live)('a row past the cap, on a real postgres', () => {
  beforeAll(async () => {
    fx = await pgFixture();
  });
  afterAll(() => fx?.drop());

  it('one 600 MB row: TOO_LARGE at its header, the process stays up', async () => {
    let code: string | undefined;
    const mib = await peakOver(
      async () => (code = await codeOf(all("select repeat('x', 600000000)")))
    );
    expect(code).toBe('TOO_LARGE');
    expect(mib).toBeLessThan(64);
    expect(await all('select 1 as one')).toEqual([{ one: 1 }]);
  }, 60_000);

  it('five parallel 100 MB rows: all TOO_LARGE, memory bounded', async () => {
    const big = "select repeat('x', 100000000)";
    let codes: unknown[] = [];
    const mib = await peakOver(async () => {
      codes = await Promise.all(Array.from({ length: 5 }, () => codeOf(all(big))));
    });
    expect(codes).toEqual(Array(5).fill('TOO_LARGE'));
    expect(mib).toBeLessThan(64);
  }, 60_000);

  it('a legal reply near the cap (12 MB of bytea, hex on the wire) still passes', async () => {
    const rows = await all("select decode(repeat('ab', 12000000), 'hex') as b");
    expect((rows as { b: Buffer }[])[0]?.b.byteLength).toBe(12_000_000);
  }, 30_000);
});
