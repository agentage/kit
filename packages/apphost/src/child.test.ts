import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { launchSpec } from '../../extension/src/test-support/launch-spec.js';
import { tempDir } from '../../extension/src/test-support/packages.js';
import { forkLaunch } from './child.js';

// No --permission flag below 22.13: these scripts live in a temp folder no seal grant names.
const OFF = '22.12.0';
let SPEC: Awaited<ReturnType<typeof launchSpec>>;
beforeEach(async () => void (SPEC = await launchSpec()));

const script = async (body: string) => {
  const file = join(await tempDir('agentage-child-'), 'main.mjs');
  await writeFile(file, body);
  return file;
};

beforeEach(() => void vi.spyOn(process.stderr, 'write').mockImplementation(() => true));

describe('forkLaunch refusals', () => {
  it('a child that exits before its port and prints nothing: "exited with code N"', async () => {
    const main = await script('process.exit(3);');
    await expect(forkLaunch(main, undefined, undefined, OFF)(SPEC)).rejects.toThrow(
      'exited with code 3'
    );
  });

  it('a child killed by a signal before its port: "exited with signal S"', async () => {
    const main = await script("process.kill(process.pid, 'SIGTERM');");
    await expect(forkLaunch(main, undefined, undefined, OFF)(SPEC)).rejects.toThrow(
      'exited with signal SIGTERM'
    );
  });

  it('a child that reports no port in startMs is killed and says so', async () => {
    const main = await script('setInterval(() => undefined, 1000);');
    await expect(forkLaunch(main, 200, undefined, OFF)(SPEC)).rejects.toThrow(
      'reported no port in 200 ms: killed'
    );
  });

  it('its last log row is the reason', async () => {
    const row = JSON.stringify({ msg: 'Error: secret api-token has no value' });
    const main = await script(`console.error(${JSON.stringify(row)}); process.exit(1);`);
    await expect(forkLaunch(main, undefined, undefined, OFF)(SPEC)).rejects.toThrow(
      /^secret api-token has no value$/
    );
  });
});

describe('forkLaunch stderr', () => {
  it('passes to the daemon stderr with the child secret values masked', async () => {
    const write = vi.mocked(process.stderr.write);
    const spec = await launchSpec({ 'api-token': 'tok-secret-1' });
    const main = await script(
      "process.stderr.write('tok-sec'); console.error('ret-1 leaked'); process.exit(2);"
    );
    await expect(forkLaunch(main, undefined, undefined, OFF)(spec)).rejects.toThrow();
    const out = write.mock.calls.map(([text]) => String(text)).join('');
    expect(out).toContain('*** leaked');
    expect(out).not.toContain('tok-secret-1');
  });
});

describe('forkLaunch folders of a first start that fails', () => {
  it('run/{id}, the run/ above it and an empty data/{id} it made go; folders there before stay', async () => {
    const main = await script('process.exit(3);');
    await expect(forkLaunch(main, undefined, undefined, OFF)(SPEC)).rejects.toThrow('code 3');
    await expect(access(join(SPEC.configDir, 'run'))).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(access(SPEC.dataDir)).rejects.toMatchObject({ code: 'ENOENT' });
    await mkdir(join(SPEC.configDir, 'run', 'other'), { recursive: true });
    await mkdir(SPEC.dataDir, { recursive: true });
    await expect(forkLaunch(main, undefined, undefined, OFF)(SPEC)).rejects.toThrow('code 3');
    await expect(access(SPEC.dataDir)).resolves.toBeUndefined();
    await expect(access(join(SPEC.configDir, 'run', 'other'))).resolves.toBeUndefined();
  });
});

describe('forkLaunch folders of a launch that throws before the fork', () => {
  it('a live old lock beside data/{id}: refused, and no run/{id} or data/{id} is left', async () => {
    await mkdir(join(SPEC.configDir, 'data'), { recursive: true });
    await writeFile(`${SPEC.dataDir}.lock`, String(process.ppid));
    const main = await script('process.exit(3);');
    await expect(forkLaunch(main, undefined, undefined, OFF)(SPEC)).rejects.toThrow(/is open/);
    await expect(access(join(SPEC.configDir, 'run', 'probe'))).rejects.toMatchObject({
      code: 'ENOENT',
    });
    await expect(access(SPEC.dataDir)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('a folder row whose tree holds the config dir: the seal refuses it, nothing is left', async () => {
    const configDir = join(SPEC.dir, 'cfg');
    const dataDir = join(configDir, 'data', 'probe');
    const spec = { ...SPEC, dataDir, secrets: { 'api-token': 't' } };
    await expect(forkLaunch(undefined, undefined, undefined, '24.22.1')(spec)).rejects.toThrow(
      `seal: the folder ${SPEC.dir} would expose the agentage config folder`
    );
    await expect(access(join(configDir, 'run', 'probe'))).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(access(dataDir)).rejects.toMatchObject({ code: 'ENOENT' });
  });
});

describe('forkLaunch hand-over', () => {
  it('declared secrets are 0600 files in run/{id}/secrets (0700), removed once it started; TMPDIR in run/{id}; only the listed env passes', async () => {
    const out = join(await tempDir('agentage-child-'), 'seen.json');
    const main = await script(`
      import { readFileSync, statSync, writeFileSync } from 'node:fs';
      const d = process.env.AGENTAGE_SECRETS_DIR;
      const mode = (p) => statSync(p).mode & 0o777;
      const token = readFileSync(d + '/api-token', 'utf8');
      const extra = statSync(d + '/other', { throwIfNoEntry: false }) !== undefined;
      const { TMPDIR, AGENTAGE_RUN_DIR, AGENTAGE_CORE_URL } = process.env;
      const seen = { d, dir: mode(d), file: mode(d + '/api-token'), token, extra, TMPDIR, AGENTAGE_RUN_DIR, AGENTAGE_CORE_URL, keys: Object.keys(process.env) };
      writeFileSync(${JSON.stringify(out)}, JSON.stringify(seen));
      process.send({ type: 'ready', port: 1 });
      setInterval(() => undefined, 1000);
    `);
    process.env['S111_NOT_PASSED'] = 'x';
    // G1: a daemon child stays on PGlite even when the daemon's own env names an estate store.
    process.env['AGENTAGE_STORE_URL_FILE'] = '/run/secrets/store-url';
    process.env['AGENTAGE_CORE_URL'] = 'https://core.b.io';
    try {
      const secrets = { 'api-token': 'tok', other: 'not declared' };
      const child = await forkLaunch(main, undefined, undefined, OFF)({ ...SPEC, secrets });
      await child.stop();
    } finally {
      delete process.env['S111_NOT_PASSED'];
      delete process.env['AGENTAGE_STORE_URL_FILE'];
      delete process.env['AGENTAGE_CORE_URL'];
    }
    const seen = JSON.parse(await readFile(out, 'utf8')) as Record<string, unknown> & { d: string };
    const run = join(SPEC.configDir, 'run', 'probe');
    expect(seen).toMatchObject({ dir: 0o700, file: 0o600, token: 'tok', extra: false });
    expect(seen).toMatchObject({
      d: join(run, 'secrets'),
      TMPDIR: join(run, 'tmp'),
      AGENTAGE_RUN_DIR: run,
      AGENTAGE_CORE_URL: 'https://core.b.io',
    });
    await expect(access(seen.d)).rejects.toMatchObject({ code: 'ENOENT' });
    const allowed =
      /^(PORT|AGENTAGE_.*|NODE_CHANNEL_.*|PATH|HOME|TMPDIR|LANG|NODE_EXTRA_CA_CERTS)$/;
    expect((seen['keys'] as string[]).filter((k) => !allowed.test(k))).toEqual([]);
    expect(seen['keys']).not.toContain('AGENTAGE_STORE_URL_FILE');
  });
});
