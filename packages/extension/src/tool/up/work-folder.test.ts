import { describe, expect, it } from 'vitest';
import { validateManifest } from '../../manifest/read-manifest.js';
import { SPEC_MANIFEST } from '../../test-support/packages.js';
import { composeFile } from './compose.js';

const TAGS = Object.fromEntries(
  ['pages', 'ui', 'api', 'mcp', 'worker'].map((part) => [part, `probe-${part}:0.1.0`])
);
const FILES = { project: 'p', recordFile: '/x/record.json', gatewayFile: '/x/gateway.yml' };

const servicesWith = (worker: unknown) => {
  const parts = { ...SPEC_MANIFEST.agentage.parts, worker };
  const pkg = validateManifest({
    ...SPEC_MANIFEST,
    agentage: { ...SPEC_MANIFEST.agentage, parts },
  });
  return composeFile({ pkg, tags: TAGS, ...FILES }).services as Record<
    string,
    Record<string, unknown>
  >;
};

describe('up --docker gives the worker its work folder', () => {
  it('a tmpfs of the asked size at /work, and AGENTAGE_WORK_DIR, in the worker only', () => {
    const services = servicesWith({ own: true, work: { sizeMb: 256 } });
    expect(services['worker']?.['tmpfs']).toEqual(['/work:size=256m,uid=1000,gid=1000,mode=0700']);
    expect(services['worker']?.['environment']).toMatchObject({ AGENTAGE_WORK_DIR: '/work' });
    for (const part of ['api', 'mcp', 'pages', 'ui']) {
      expect(services[part]).not.toHaveProperty('tmpfs');
      expect(services[part]?.['environment']).not.toHaveProperty('AGENTAGE_WORK_DIR');
    }
  });

  it('no folder for a worker with no work ask', () => {
    for (const worker of [true, { own: true }, { own: true, egress: ['github.com'] }]) {
      const services = servicesWith(worker);
      expect(services['worker']).not.toHaveProperty('tmpfs');
      expect(services['worker']?.['environment']).not.toHaveProperty('AGENTAGE_WORK_DIR');
    }
  });
});
