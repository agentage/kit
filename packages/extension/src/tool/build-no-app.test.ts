import { describe, expect, it, vi } from 'vitest';
import { API_MANIFEST, DIGEST, json, SHA, tempPackage } from '../test-support/packages.js';
import type * as AppLoad from './app-load.js';
import { build } from './build.js';
import { type Docker } from './docker.js';
import { type Run } from './exec.js';

// The library looks absent, so the kit's own node_modules cannot hide a check that runs too early.
const MISSING = 'the app build needs @agentage/components';
const appLoad = vi.hoisted(() => ({ calls: 0 }));
vi.mock('./app-load.js', async (load) => ({
  ...(await load<typeof AppLoad>()),
  requireBuildDeps: () => {
    appLoad.calls++;
    throw new Error(MISSING);
  },
}));

const run: Run = async () => ({ code: 0, stdout: `${'c'.repeat(40)}\n` });
const docker: Docker = { build: async () => undefined, push: async () => DIGEST };
const ENV = { COMMIT_SHA: SHA, BUILD_TIME: '2026-11-29T00:00:00Z' };

const probe = (agentage: object) =>
  tempPackage({
    'package.json': json({ ...API_MANIFEST, scripts: { build: 'tsc' }, agentage }),
    'package-lock.json': json({ lockfileVersion: 3 }),
    'dist/api/index.js': 'export const create = () => null;',
    'openapi.json': json({ openapi: '3.1.0', info: { version: '0.1.0' }, paths: {} }),
  });

describe('build and the @agentage/components check', () => {
  it('a manifest without an app part never runs the app check', async () => {
    const dir = await probe(API_MANIFEST.agentage);
    await expect(build({ dir, env: ENV }, { run, docker, tmpRoot: dir })).resolves.toMatchObject({
      id: 'probe',
    });
    expect(appLoad.calls).toBe(0);
  });

  it('a manifest with an app part runs it and stops with the clear error', async () => {
    const agentage = { ...API_MANIFEST.agentage, parts: { api: true, app: true } };
    const dir = await probe({ ...agentage, app: { title: 'Probe' } });
    await expect(build({ dir, env: ENV }, { run, docker, tmpRoot: dir })).rejects.toThrow(MISSING);
    expect(appLoad.calls).toBe(1);
  });
});
