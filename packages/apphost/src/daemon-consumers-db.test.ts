import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { json } from '../../extension/src/test-support/packages.js';
import { BUILT_MAIN as MAIN } from '../../extension/src/test-support/launch-spec.js';
import { forkLaunch } from './child.js';
import { startHarness, type Harness } from './test-support/daemon-harness.js';
import {
  type KEEPER,
  KEEPER_SECRETS,
  keeperPackage,
  scribePackage,
} from './test-support/shared-fixture.js';

// setAuthorizer is in node:sqlite from Node 24.10; CI's Node 24 leg must run these, never skip.
const REQUIRED = process.env['REQUIRE_SQLITE_AUTHORIZER'] === '1';
const [major = 0, minor = 0] = process.versions.node.split('.').map(Number);
const AUTHORIZER = major > 24 || (major === 24 && minor >= 10);
const WORKER = fileURLToPath(
  new URL('../../extension/dist/database/db-worker.js', import.meta.url)
);

let h: Harness;
let keeperDir = '';
type Row = { id: string; state: string; error?: string };
const row = async (id: string) =>
  ((await h.call('GET', '/host/extensions')).body as { data: Row[] }).data.find((e) => e.id === id);
const insert = async () => {
  const sql = encodeURIComponent("INSERT INTO notes (body) VALUES ('s')");
  const res = await h.call('GET', `/api/scribe/db?name=keeper.notes&op=run&sql=${sql}`);
  return (res.body as { data: { ok: boolean } }).data;
};

const shareNotes = async (share: 'read' | 'write') => {
  const file = join(keeperDir, 'package.json');
  const pkg = JSON.parse(await readFile(file, 'utf8')) as { agentage: typeof KEEPER };
  pkg.agentage.databases.notes.share = share;
  await writeFile(file, JSON.stringify(pkg));
  expect((await h.call('POST', '/host/extensions/keeper/reload', {})).status).toBe(200);
};

describe.runIf(AUTHORIZER || REQUIRED)('a database share narrowed, then widened again', () => {
  beforeEach(async () => {
    vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    h = await startHarness({ launch: forkLaunch(MAIN), dbWorker: WORKER });
    await writeFile(join(h.configDir, 'secrets.json'), json(KEEPER_SECRETS), { mode: 0o600 });
    keeperDir = await keeperPackage();
    for (const dir of [keeperDir, await scribePackage()])
      expect((await h.call('POST', '/host/extensions', { source: dir })).status).toBe(201);
  }, 60_000);
  afterEach(async () => {
    await h.daemon.stop();
    vi.restoreAllMocks();
  });

  it('runs on Node 24.10 or later when CI asks for it', () => expect(AUTHORIZER).toBe(true));

  it('fails the :write consumer by name, then starts it again on the next owner reload', async () => {
    expect(await insert()).toMatchObject({ ok: true });
    await shareNotes('read');
    expect(await row('scribe')).toMatchObject({
      state: 'failed',
      error: 'uses keeper.notes:write: keeper shares database notes to read only',
    });
    await shareNotes('write');
    expect(await row('scribe')).toMatchObject({ state: 'running' });
    expect(await insert()).toMatchObject({ ok: true });
  });
});
