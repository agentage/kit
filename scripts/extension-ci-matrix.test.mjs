import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const hasJq = spawnSync('jq', ['--version']).status === 0;
if (!hasJq) console.warn('jq is missing: the extension CI matrix tests are skipped');

const workflow = readFileSync(
  new URL('../.github/workflows/_extension-ci.yml', import.meta.url),
  'utf8'
);
const filter = /jq -c --arg dir "extensions\/\$n" '([^']+)'/.exec(workflow)?.[1] ?? '';

const row = (agentage) =>
  JSON.parse(
    execFileSync('jq', ['-c', '--arg', 'dir', 'extensions/x', filter], {
      input: JSON.stringify({ agentage: { id: 'x', ...agentage } }),
    }).toString()
  );

describe.skipIf(!hasJq)('the extension CI matrix row', () => {
  it('finds the filter in the workflow', () => {
    expect(filter).toContain('localOnly');
  });

  it('keeps the gate and the release of an extension with no databases or uses', () => {
    expect(row({})).toMatchObject({ data: false, localOnly: false });
  });

  it('databases only: cloud, not local-only', () => {
    expect(row({ databases: { main: {} } })).toMatchObject({ data: true, localOnly: false });
  });

  it('uses only: local-only', () => {
    expect(row({ uses: { owner: ['db'] } })).toMatchObject({ data: false, localOnly: true });
  });

  it('databases and uses: local-only', () => {
    expect(row({ databases: { main: {} }, uses: { owner: ['db'] } })).toMatchObject({
      data: true,
      localOnly: true,
    });
  });

  it('an empty uses list does not count', () => {
    expect(row({ uses: { owner: [] } })).toMatchObject({ localOnly: false });
  });

  it('no store is an empty string, the value that picks the plain runner for verify', () => {
    expect(row({}).store).toBe('');
    expect(row({ parts: { store: 'postgres' } }).store).toBe('postgres');
    expect(workflow).toContain("matrix.store == '' && inputs.runner || inputs.docker-runner");
  });
});

describe('the ClickHouse of the store tests', () => {
  it('lets the store user make a login with limited rights', () => {
    // Run on 26.8: entrypoint.sh writes this flag as access_management of CLICKHOUSE_USER, default 0.
    expect(workflow).toContain('-e "CLICKHOUSE_USER=$ID"');
    expect(workflow).toContain('-e CLICKHOUSE_DEFAULT_ACCESS_MANAGEMENT=1');
  });
});
