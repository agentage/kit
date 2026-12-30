import { createServer as createTlsServer } from 'node:https';
import { type AddressInfo } from 'node:net';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GRACE_MS } from './build-grace.js';
import { createCloudDiscovery, EVERY_MS, headersOf, MISSES, READ_MS } from './cloud-discovery.js';
import { readDocument } from './document-read.js';
import { type Entries } from './entries.js';
import { type Lane } from './lane.js';
import { tempDir } from '../../extension/src/test-support/packages.js';
import { entriesOf, startRuns } from './cloud-run.js';
import {
  closeUpstreams,
  docOf,
  OWN,
  OWN_HOST,
  quietLog,
  upstream,
} from './test-support/cloud-upstream.js';

afterEach(closeUpstreams);

// One supervisor entry whose run gives this address, as the upstream runner does.
const entriesAt = (id: string, address: string, ...more: string[]): Entries =>
  entriesOver(id, () => [address, ...more]);

// The same with a list that changes: an address can leave the rows and come back.
const entriesOver = (id: string, addresses: () => string[]): Entries => {
  const lane = { child: { addresses } } as unknown as Lane;
  return new Map([[id, { id, install: { id }, state: 'running', version: '1.0.0', lane }]]);
};

describe('through the supervisor and the upstream runner (J.4.3 one seam)', () => {
  it('rows and addresses from the runner, state from discovery; a row with no upstream is refused by the runner', async () => {
    const up = await upstream(docOf('echo'));
    up.health = 500;
    const extensions = [
      { id: 'echo', version: '1.0.0' },
      { id: 'lost', version: '1.0.0' },
    ];
    const upstreams = [{ id: 'echo', service: 'echo', address: up.address }];
    const files = { installation: { host: 'site', extensions }, upstreams };
    const entries = entriesOf(files);
    const log = quietLog();
    const d = createCloudDiscovery({ ...files, entries, own: OWN, log, onChange: vi.fn() });
    const installationFile = join(await tempDir('agentage-cloud-'), 'installation.json');
    const stop = await startRuns({ files, installationFile, own: OWN, log, discovery: d }, entries);
    await d.refresh();
    const states = d.current().document.extensions.map((e) => [e.id, e.state]);
    expect(states).toEqual([
      ['echo', 'running'],
      ['lost', 'starting'],
    ]);
    expect(entries.get('lost')?.error).toBe('no upstream for lost in the upstream list');
    expect([entries.get('echo')?.lane?.child.state(), up.healthReads]).toEqual(['running', 0]);
    await stop();
    expect(entries.get('echo')?.lane).toBeUndefined();
  });
});

describe('the read every interval (5 s in the image)', () => {
  it('start reads at once, then every interval with no refresh call; stop ends it', async () => {
    const up = await upstream(docOf('echo'));
    const installation = { host: 'site', extensions: [{ id: 'echo', version: '1.0.0' }] };
    const entries = entriesAt('echo', up.address);
    const onChange = vi.fn();
    const d = createCloudDiscovery({
      installation,
      entries,
      own: OWN,
      log: quietLog(),
      onChange,
      everyMs: 30,
    });
    await d.start();
    up.doc = undefined;
    await vi.waitFor(() => expect(d.current().document.extensions[0]?.state).toBe('down'));
    d.stop();
    expect([onChange.mock.calls.length, EVERY_MS, READ_MS, up.healthReads]).toEqual([
      2, 5_000, 3_000, 0,
    ]);
  });
});

describe('readDocument: an answer from outside the host', () => {
  const body = (status: number, text: string, wait = 0) =>
    upstream(undefined).then((up) => {
      up.custom = (_req, res) => {
        const send = () => res.writeHead(status).end(text);
        if (wait) setTimeout(send, wait);
        else send();
        return true;
      };
      return up.address;
    });

  it.each([
    ['a 500', 500, '{}', 0],
    ['a body that is not JSON', 200, '<html>', 0],
    ['a body over 256 KiB', 200, JSON.stringify({ pad: 'x'.repeat(300 * 1024) }), 0],
    ['an answer slower than the read time', 200, '{}', 400],
  ])('%s is no document', async (_n, status, text, wait) => {
    expect(await readDocument(await body(status, text, wait), 100)).toBeUndefined();
  });

  it('a closed port is no document', async () => {
    expect(await readDocument('http://127.0.0.1:1', 500)).toBeUndefined();
  });
});

describe('createCloudDiscovery: one read at a time, read as the edge asks', () => {
  it('reads with the Host and x-forwarded-proto of AGENTAGE_URL; parallel refreshes share one read', async () => {
    const up = await upstream(docOf('echo'));
    const hosts: (string | undefined)[] = [];
    up.server.prependListener('request', (req: { headers: Record<string, string> }) =>
      hosts.push(`${req.headers['host']} ${req.headers['x-forwarded-proto']}`)
    );
    const installation = { host: 'site', extensions: [{ id: 'echo', version: '1.0.0' }] };
    const onChange = vi.fn();
    const entries = entriesAt('echo', up.address);
    const d = createCloudDiscovery({
      installation,
      entries,
      own: OWN,
      log: quietLog(),
      onChange,
    });
    await Promise.all([d.refresh(), d.refresh(), d.refresh()]);
    expect(hosts).toEqual([`${OWN_HOST} https`]);
    expect(headersOf(`${OWN}/`)).toEqual({ host: OWN_HOST, 'x-forwarded-proto': 'https' });
    expect(onChange).toHaveBeenCalledTimes(1);
    await d.refresh();
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('an https row is named by its address in SNI, never by the Host of AGENTAGE_URL', async () => {
    const names: string[] = [];
    const tls = createTlsServer({
      SNICallback: (name, done) => (names.push(name), done(new Error('x'))),
    });
    tls.on('tlsClientError', () => undefined);
    await new Promise<void>((resolve) => tls.listen(0, '127.0.0.1', resolve));
    const address = `https://localhost:${(tls.address() as AddressInfo).port}`;
    expect(await readDocument(address, 500)).toBeUndefined();
    expect(names).toEqual(['localhost']);
    tls.close();
  });

  it('the run state the upstream runner gives is a view of the discovery state', async () => {
    const up = await upstream(docOf('echo'));
    const installation = { host: 'site', extensions: [{ id: 'echo', version: '1.0.0' }] };
    const entries = entriesAt('echo', up.address);
    const d = createCloudDiscovery({
      installation,
      entries,
      own: OWN,
      log: quietLog(),
      onChange: vi.fn(),
    });
    expect([d.stateOf('echo'), d.stateOf('nobody')]).toEqual(['down', 'down']);
    await d.refresh();
    expect(d.stateOf('echo')).toBe('running');
    up.health = 500;
    up.doc = undefined;
    await d.refresh();
    await d.refresh();
    expect([d.stateOf('echo'), up.healthReads]).toEqual(['down', 0]);
  });

  it('a refresh that throws is logged and never stops the host', async () => {
    const up = await upstream(docOf('echo'));
    const installation = { host: 'site', extensions: [{ id: 'echo', version: '1.0.0' }] };
    const entries = entriesAt('echo', up.address);
    const log = { ...quietLog(), warn: vi.fn() };
    const onChange = vi
      .fn()
      .mockImplementationOnce(() => undefined)
      .mockImplementation(() => {
        throw new Error('feed broke');
      });
    const d = createCloudDiscovery({ installation, entries, own: OWN, log, onChange });
    await d.refresh();
    up.doc = undefined;
    await d.refresh();
    await d.refresh();
    expect(log.warn).toHaveBeenCalledWith('discovery refresh failed', { reason: 'feed broke' });
    expect(d.current().document.extensions[0]?.state).toBe('down');
  });
});

describe('one slow or failed read is not an outage (F1)', () => {
  const discovery = async (readMs = 3_000) => {
    const up = await upstream(docOf('echo'));
    const installation = { host: 'site', extensions: [{ id: 'echo', version: '1.0.0' }] };
    const log = { ...quietLog(), warn: vi.fn() };
    const onChange = vi.fn();
    const entries = entriesAt('echo', up.address);
    const d = createCloudDiscovery({ installation, entries, own: OWN, log, onChange, readMs });
    await d.refresh();
    return { up, d, log, onChange };
  };

  it('a read slower than the read time keeps running; the next good read changes nothing', async () => {
    const { up, d, log, onChange } = await discovery(500);
    up.custom = (_req, res) => (setTimeout(() => res.end(JSON.stringify(up.doc)), 1_500), true);
    await d.refresh();
    expect([d.stateOf('echo'), d.servedBy('echo')]).toEqual(['running', [up.address]]);
    up.custom = undefined;
    await d.refresh();
    await d.refresh();
    expect([d.stateOf('echo'), onChange.mock.calls.length, MISSES]).toEqual(['running', 1, 2]);
    expect(log.warn).toHaveBeenCalledWith('document read missed, last document kept', {
      upstream: up.address,
      misses: 1,
    });
  });

  it('a row with no answer for MISSES reads in a row is down, and running again on an answer', async () => {
    const { up, d } = await discovery();
    const doc = up.doc;
    up.doc = undefined;
    const states: string[] = [];
    for (let i = 0; i < MISSES; i++) states.push((await d.refresh(), d.stateOf('echo')));
    up.doc = doc;
    await d.refresh();
    expect([...states, d.stateOf('echo')]).toEqual(['running', 'down', 'running']);
  });

  it('a miss between two answers starts the count again', async () => {
    const { up, d } = await discovery();
    const doc = up.doc;
    const states: string[] = [];
    for (const answer of [false, true, false, true]) {
      up.doc = answer ? doc : undefined;
      states.push((await d.refresh(), d.stateOf('echo')));
    }
    expect(states).toEqual(['running', 'running', 'running', 'running']);
  });

  it('an upstream that leaves the rows drops its kept document', async () => {
    const up = await upstream(docOf('echo'));
    const at = { address: up.address };
    const lane = { child: { addresses: () => [at.address] } } as unknown as Lane;
    const entries: Entries = new Map([
      ['echo', { id: 'echo', install: { id: 'echo' }, state: 'running', version: '1.0.0', lane }],
    ]);
    const installation = { host: 'site', extensions: [{ id: 'echo', version: '1.0.0' }] };
    const d = createCloudDiscovery({
      installation,
      entries,
      own: OWN,
      log: quietLog(),
      onChange: vi.fn(),
    });
    await d.refresh();
    at.address = 'http://127.0.0.1:1';
    await d.refresh();
    at.address = up.address;
    up.doc = undefined;
    await d.refresh();
    expect(d.stateOf('echo')).toBe('down');
  });

  it('a row that never answered keeps no document: starting, never running', async () => {
    const up = await upstream(undefined);
    const installation = { host: 'site', extensions: [{ id: 'echo', version: '1.0.0' }] };
    const entries = entriesAt('echo', up.address);
    const d = createCloudDiscovery({
      installation,
      entries,
      own: OWN,
      log: quietLog(),
      onChange: vi.fn(),
    });
    await d.refresh();
    expect(d.current().document.extensions[0]?.state).toBe('starting');
  });
});

describe('a document of another build during a deploy', () => {
  const [OLD, NEW] = ['1.0.0', '2.0.0'];
  const build = (version: string, serves?: string[]) => ({
    ...docOf('echo', serves),
    version,
    commit: (version === OLD ? 'a' : 'b').repeat(40),
  });
  const router = async (installed: string, ...docs: unknown[]) => {
    const ups = await Promise.all(docs.map((doc) => upstream(doc)));
    const extensions = [{ id: 'echo', version: installed, expose: { api: 'public' as const } }];
    const log = { ...quietLog(), warn: vi.fn() };
    const clock = { ms: 0 };
    const rows = ups.map((up) => up.address);
    const d = createCloudDiscovery({
      installation: { host: 'site', extensions },
      entries: entriesOver('echo', () => rows),
      own: OWN,
      log,
      onChange: vi.fn(),
      now: () => clock.ms,
    });
    // One pass at this time: the state and the version in the host document.
    const pass = async (ms: number) => {
      clock.ms = ms;
      await d.refresh();
      const row = d.current().document.extensions[0];
      return `${row?.state} ${row?.version}`;
    };
    const warned = () => log.warn.mock.calls.map(([line]) => line as string);
    return { d, up: ups[0]!, ups, rows, pass, warned };
  };

  it.each([
    ['an old router with a new task', OLD, NEW],
    ['a new router with an old task', NEW, OLD],
  ])('%s: served for 60 s with the served version, then down', async (_n, installed, served) => {
    const { d, up, pass, warned } = await router(installed, build(served));
    expect(await pass(0)).toBe(`running ${served}`);
    expect(d.current().routes.map((r) => r.upstream)).toEqual([up.address]);
    expect(await pass(GRACE_MS - 1)).toBe(`running ${served}`);
    expect(warned()).toEqual(['document of another build served for now']);
    expect(await pass(GRACE_MS)).toBe(`down ${installed}`);
    expect(await pass(GRACE_MS * 2)).toBe(`down ${installed}`);
    expect(warned()).toEqual(['document of another build served for now', 'document refused']);
    expect([GRACE_MS, d.servedBy('echo')]).toEqual([60_000, []]);
  });

  it('a document that matches resets the clock; no answer does not', async () => {
    const { up, pass } = await router(OLD, build(NEW));
    await pass(0);
    up.doc = build(OLD);
    expect(await pass(30_000)).toBe('running 1.0.0');
    up.doc = build(NEW);
    expect(await pass(50_000)).toBe('running 2.0.0');
    expect(await pass(100_000)).toBe('running 2.0.0');
    up.doc = undefined;
    await pass(105_000);
    up.doc = build(NEW);
    expect(await pass(110_000)).toBe('down 1.0.0');
  });

  it.each([
    ['another id', { ...docOf('other'), version: NEW }],
    ['a broken schema', { ...build(NEW), serves: undefined }],
  ])('%s is refused at once, also inside the time', async (_n, bad) => {
    const { up, pass } = await router(OLD, build(NEW));
    expect(await pass(0)).toBe('running 2.0.0');
    up.doc = bad;
    expect(await pass(5_000)).toBe('down 1.0.0');
  });

  it('two services of one row on two builds: each upstream has its own clock', async () => {
    const { d, ups, pass } = await router(OLD, build(OLD, ['api']), build(OLD, ['pages']));
    const [api, pages] = ups.map((up) => up.address);
    await pass(0);
    ups[1]!.doc = build(NEW, ['pages']);
    expect([await pass(10_000), d.servedBy('echo')]).toEqual(['running 1.0.0', [api, pages]]);
    ups[0]!.doc = build(NEW, ['api']);
    expect([await pass(40_000), d.servedBy('echo')]).toEqual(['running 2.0.0', [api, pages]]);
    expect([await pass(70_000), d.servedBy('echo')]).toEqual(['running 2.0.0', [api]]);
    expect([await pass(100_000), d.servedBy('echo')]).toEqual(['down 1.0.0', []]);
  });

  it('a new router with one old service: only the old one is refused after the time', async () => {
    const { d, ups, pass } = await router(NEW, build(OLD, ['api']), build(NEW, ['pages']));
    const [api, pages] = ups.map((up) => up.address);
    expect([await pass(0), d.servedBy('echo')]).toEqual(['running 1.0.0', [api, pages]]);
    expect([await pass(GRACE_MS), d.servedBy('echo')]).toEqual(['running 2.0.0', [pages]]);
  });

  it('a service that matches is not refused when an old one is still tolerated', async () => {
    const { d, ups, pass } = await router(NEW, build(NEW, ['api']), build(OLD, ['pages']));
    const [api, pages] = ups.map((up) => up.address);
    await pass(0);
    ups[0]!.doc = build(OLD, ['api']);
    ups[1]!.doc = build(NEW, ['pages']);
    expect([await pass(10_000), d.servedBy('echo')]).toEqual(['running 1.0.0', [api, pages]]);
    expect([await pass(GRACE_MS), d.servedBy('echo')]).toEqual(['running 1.0.0', [api, pages]]);
    expect([await pass(70_000), d.servedBy('echo')]).toEqual(['running 2.0.0', [pages]]);
  });

  it('an upstream that leaves the rows drops its clock: a new time when it is back', async () => {
    const { rows, pass, warned } = await router(OLD, build(NEW));
    await pass(0);
    const [address] = rows.splice(0);
    await pass(30_000);
    rows.push(address!);
    expect(await pass(50_000)).toBe('running 2.0.0');
    expect(await pass(50_000 + GRACE_MS - 1)).toBe('running 2.0.0');
    expect(await pass(50_000 + GRACE_MS)).toBe('down 1.0.0');
    expect(warned().filter((line) => line.includes('another build'))).toHaveLength(2);
  });
});
