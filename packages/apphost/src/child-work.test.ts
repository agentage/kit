import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { launchSpec } from '../../extension/src/test-support/launch-spec.js';
import { API_MANIFEST, json, tempDir } from '../../extension/src/test-support/packages.js';
import { forkLaunch } from './child.js';

const OFF = '22.12.0';

beforeEach(() => void vi.spyOn(process.stderr, 'write').mockImplementation(() => true));

const seenBy = async (worker: unknown) => {
  const spec = await launchSpec();
  const parts = { ...API_MANIFEST.agentage.parts, worker };
  const manifest = { ...API_MANIFEST, agentage: { ...API_MANIFEST.agentage, parts } };
  await writeFile(join(spec.dir, 'package.json'), json(manifest));
  const out = join(await tempDir('agentage-child-'), 'seen.json');
  const main = join(await tempDir('agentage-child-'), 'main.mjs');
  await writeFile(
    main,
    `import { readdirSync, statSync, writeFileSync } from 'node:fs';
    const w = process.env.AGENTAGE_WORK_DIR;
    const seen = w ? { w, mode: statSync(w).mode & 0o777, files: readdirSync(w) } : {};
    writeFileSync(${JSON.stringify(out)}, JSON.stringify(seen));
    process.send({ type: 'ready', port: 1 });
    setInterval(() => undefined, 1000);`
  );
  const launch = forkLaunch(main, undefined, undefined, OFF);
  const first = await launch(spec);
  await first.stop();
  const seen = JSON.parse(await readFile(out, 'utf8')) as { w?: string };
  if (seen.w) await writeFile(join(seen.w, 'left.txt'), 'x');
  await (await launch(spec)).stop();
  const again = JSON.parse(await readFile(out, 'utf8')) as Record<string, unknown>;
  return { spec, again };
};

describe('the work folder of a daemon child', () => {
  it('is run/{id}/work, 0700 and empty at each start, for a worker that asks for work', async () => {
    const { spec, again } = await seenBy({ own: true, work: { sizeMb: 64 } });
    const work = join(spec.configDir, 'run', 'probe', 'work');
    expect(again).toEqual({ w: work, mode: 0o700, files: [] });
  });

  it('is not given to a worker with no work ask', async () => {
    expect((await seenBy({ own: true })).again).toEqual({});
    expect((await seenBy(true)).again).toEqual({});
  });
});
