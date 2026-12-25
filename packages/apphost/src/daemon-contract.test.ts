import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  DaemonExtensionRowSchema,
  DaemonExtensionSchema,
  DaemonFileSchema,
  DaemonHealthSchema,
  DaemonReloadSchema,
} from '@agentage/extension/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type z } from 'zod';
import { gitPackage } from '../../extension/src/test-support/git-fixture.js';
import { hostedPackage } from '../../extension/src/test-support/hosted-fixture.js';
import { type Launch } from './child.js';
import { type Installer } from './supervisor.js';
import {
  type Harness,
  startHarness,
  tempConfigDir,
  writeSecrets,
} from './test-support/daemon-harness.js';
import { inProcessLaunch } from './test-support/in-process-launch.js';

let h: Harness;
beforeEach(() => void vi.spyOn(process.stderr, 'write').mockImplementation(() => true));
afterEach(async () => {
  await h.daemon.stop();
  vi.restoreAllMocks();
});

const launchWith = (seal: 'on' | 'off'): Launch =>
  Object.assign((spec: Parameters<Launch>[0]) => inProcessLaunch(spec), { seal });

// The schema drops a key it does not name, so an equal value proves that it names every key sent.
const covers = (schema: z.ZodType, body: unknown) => expect(schema.parse(body)).toEqual(body);
const health = async () => (await h.call('GET', '/health')).body;
const dataOf = async (...call: Parameters<Harness['call']>) =>
  ((await h.call(...call)).body as { data: unknown }).data;

describe('what the daemon writes and answers is what the contracts say', () => {
  it('daemon.json, a running row, the list and a reload', async () => {
    const configDir = await tempConfigDir();
    await writeSecrets(configDir);
    h = await startHarness({ configDir, launch: launchWith('on') });
    covers(DaemonFileSchema, JSON.parse(await readFile(join(configDir, 'daemon.json'), 'utf8')));
    const added = await dataOf('POST', '/host/extensions', { source: await hostedPackage() });
    expect(added).toMatchObject({ id: 'hosted', state: 'running' });
    covers(DaemonExtensionSchema, added);
    covers(DaemonExtensionRowSchema.array(), await dataOf('GET', '/host/extensions'));
    covers(DaemonReloadSchema, await dataOf('POST', '/host/extensions/hosted/reload', {}));
    covers(DaemonHealthSchema, await health());
  });

  it('a git store under the seal: partial', async () => {
    h = await startHarness({ launch: launchWith('on') });
    await h.call('POST', '/host/extensions', { source: await gitPackage() });
    const body = await health();
    expect(body).toMatchObject({ extensions: [{ id: 'gitter', seal: 'partial' }] });
    covers(DaemonHealthSchema, body);
  });

  it('degraded: no seal, a row that waits for its secret, a bad installation.json', async () => {
    const configDir = await tempConfigDir();
    const extensions = [{ id: 'hosted', source: await hostedPackage() }, { id: '../x' }];
    await writeFile(join(configDir, 'installation.json'), JSON.stringify({ extensions }));
    h = await startHarness({ configDir, launch: launchWith('off') });
    const body = await health();
    expect(body).toMatchObject({
      status: 'degraded',
      installation: 'invalid',
      seal: 'off',
      extensions: [{ id: 'hosted', error: expect.any(String) }],
    });
    covers(DaemonHealthSchema, body);
  });

  it('an install that runs is pending', async () => {
    let end = (_err: Error) => undefined as void;
    const install = vi.fn<Installer>(() => new Promise((_ok, no) => (end = no)));
    h = await startHarness({ install });
    const posted = h.call('POST', '/host/extensions', { id: 'probe' });
    await vi.waitFor(() => expect(install).toHaveBeenCalled());
    const body = await health();
    expect(body).toMatchObject({ pending: [{ op: 'install', id: 'probe' }] });
    covers(DaemonHealthSchema, body);
    end(new Error('npm gave up'));
    await posted;
  });
});
