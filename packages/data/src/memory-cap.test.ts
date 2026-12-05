import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { configFromEnv } from './config.js';
import { capHolds } from './memory-cap.js';
import { fixtureDir } from './test-support/fixture.js';

const configWith = (more: Record<string, string> = {}) =>
  configFromEnv({ ...fixtureDir().env, ...more });

describe.runIf(existsSync('/proc/self/limits'))('the kernel memory cap of a SQLite process', () => {
  it('a process started the SQLite way reports the cap of the settings', async () => {
    expect(await capHolds(configWith())).toBe(true);
    expect(await capHolds(configWith({ AGENTAGE_DATA_SQLITE_MEMORY_MB: '160' }))).toBe(true);
  });

  it('fails closed: a process that does not start or report is no cap', async () => {
    expect(await capHolds(configWith(), '/nonexistent/probe.js')).toBe(false);
  });
});

describe('the cap check', () => {
  it('only the test flag skips it', async () => {
    expect(await capHolds(configWith({ AGENTAGE_DATA_TEST_NO_CAP: '1' }), '/nope.js')).toBe(true);
  });
});
