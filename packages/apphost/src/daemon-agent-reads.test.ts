import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  type AgentDaemon,
  agentText,
  eventsOf,
  RUNS,
  startAgentDaemon,
  writeAgent,
} from './test-support/agent-package.js';

let d: AgentDaemon;
beforeEach(() => void vi.spyOn(process.stderr, 'write').mockImplementation(() => true));
afterEach(async () => {
  await d.daemon.stop();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

interface Row {
  id: string;
  status: string;
}
interface Answer {
  data: Row[];
  meta: { nextCursor: string | null; total: number };
  error: { code: string };
}

const daemonWith = async (engine: string) => {
  vi.stubEnv('AGENTAGE_AGENT_ENGINE', engine);
  d = await startAgentDaemon();
};
const read = async (path: string, body?: unknown) => {
  const res = await d.send(path, body);
  return { status: res.status, ...((await res.json()) as Answer) };
};
const start = async (question: string, more: object = {}, path = RUNS) => {
  const res = await d.send(path, { input: { question }, ...more });
  return ((await res.json()) as { data: Row }).data.id;
};
const RUNS_OF_HOST = '/agent/_runs';
const idsOf = async (path: string) => (await read(path)).data.map(({ id }) => id);

describe('the runs of the host', () => {
  it('gives pages, newest first, with a total', async () => {
    await daemonWith('fake');
    const ids = [await start('1'), await start('2'), await start('3')].reverse();
    const first = await read(`${RUNS}?limit=2`);
    expect(first.data.map(({ id }) => id)).toEqual(ids.slice(0, 2));
    expect(first.meta).toMatchObject({ total: 3, nextCursor: expect.any(String) });
    const next = await read(`${RUNS}?limit=2&cursor=${first.meta.nextCursor}`);
    expect(next.data.map(({ id }) => id)).toEqual(ids.slice(2));
    expect(next.meta).toEqual({ total: 3, nextCursor: null });
  });

  it('gives the page of an app the runs of its own agents only', async () => {
    await daemonWith('fake');
    const ask = await start('1');
    const from = async (app: string) => {
      const res = await d.send(RUNS_OF_HOST, undefined, { 'x-agentage-app': app });
      return (await res.json()) as Answer;
    };
    expect(await from('all')).toMatchObject({ data: [{ id: ask }], meta: { total: 1 } });
    expect(await from('al')).toMatchObject({ data: [], meta: { total: 0, nextCursor: null } });
  });

  it('takes more than one value in a filter', async () => {
    await daemonWith('fake');
    await writeAgent(d.dir, 'two', agentText('two'));
    const ask = await start('1');
    const two = await start('2', { trigger: 'api' }, '/agent/all/two/runs');
    await vi.waitFor(async () =>
      expect(await idsOf('/agent/_runs?status=completed,failed')).toEqual([two, ask])
    );
    expect(await idsOf('/agent/_runs?agent=all/ask,all/none')).toEqual([ask]);
    expect(await idsOf('/agent/_runs?agent=all/ask,all/two')).toEqual([two, ask]);
    expect(await idsOf('/agent/_runs?trigger=api,cron')).toEqual([two]);
    expect(await read('/agent/_runs?status=expired')).toMatchObject({
      data: [],
      meta: { total: 0 },
    });
  });

  it.each(['status=completed,nope', 'agent=ask', 'trigger=x', 'limit=0', 'cursor=x'])(
    'refuses %s',
    async (query) => {
      await daemonWith('fake');
      expect(await read(`/agent/_runs?${query}`)).toMatchObject({
        status: 400,
        error: { code: 'VALIDATION_ERROR' },
      });
    }
  );
});

describe('one run', () => {
  it('has its row, output and steps; its events continue after Last-Event-ID', async () => {
    await daemonWith('fake');
    const [first] = await d.stream('x'.repeat(90));
    const run = first?.data['run'];
    const at = `${RUNS}/${String(run)}`;
    expect((await read(at)).data).toEqual({
      id: run,
      agent: 'all/ask',
      version: '1.0.0',
      status: 'completed',
      trigger: 'manual',
      where: 'local',
      model: { provider: 'fake', name: 'fake' },
      startedAt: expect.any(String),
      ms: expect.any(Number),
      usage: expect.objectContaining({ turns: 1, toolCalls: 1 }),
      title: 'x'.repeat(80),
      output: expect.stringContaining('pong'),
      steps: [{ call: 'c1', tool: 'all_echo', ok: true, ms: expect.any(Number) }],
    });
    const rest = await d.send(`${at}/events`, undefined, { 'last-event-id': '4' });
    expect(eventsOf(await rest.text()).map(({ id }) => id)).toEqual([5, 6]);
    expect(await read(`${at}/input`, { request: 'r', value: 'v' })).toMatchObject({
      status: 409,
      error: { code: 'REQUEST_NOT_OPEN' },
    });
  });

  it.each([
    ['fake', {}, 'failed', { error: 'tool', message: expect.stringMatching(/./) }],
    ['fake-loop', { question: 'ping' }, 'expired', { limit: 'turns' }],
  ])('on the engine %s says why it ended; a list does not', async (engine, input, status, why) => {
    await daemonWith(engine);
    const res = await d.send(RUNS, { input, stream: true });
    const run = String(eventsOf(await res.text())[0]?.data['run']);
    expect((await read(`${RUNS}/${run}`)).data).toMatchObject({ id: run, status, ...why });
    const [row] = (await read(RUNS)).data;
    expect(row).toMatchObject({ id: run, status });
    for (const key of Object.keys(why)) expect(row).not.toHaveProperty(key);
  });

  it('ends its stream with run.cancelled; a second cancel changes nothing', async () => {
    await daemonWith('fake-loop');
    await writeAgent(d.dir, 'ask', agentText('ask').replace('turns: 2', 'turns: 50'));
    const at = `${RUNS}/${await start('ping')}`;
    const events = await d.send(`${at}/events`);
    const cancel = () => d.send(`${at}/cancel`, {}).then((res) => res.json());
    expect(await cancel()).toMatchObject({ data: { status: 'cancelled' } });
    expect(eventsOf(await events.text()).at(-1)?.event).toBe('run.cancelled');
    expect(await cancel()).toMatchObject({ data: { status: 'cancelled' } });
  });

  it('names the notes of its answer and which ones it read, with cite on', async () => {
    await daemonWith('fake');
    const run = 'run_00000000000a';
    const usage = { turns: 1, toolCalls: 1, toolErrors: 0, tokensIn: 0, tokensOut: 0, credits: 0 };
    const model = { provider: 'fake', name: 'fake' };
    const of = { run, agent: 'all/ask', version: '1.0.0', hash: 'h', where: 'local', model };
    const events = [
      { type: 'run.started', ...of },
      { type: 'tool.started', call: 'c1', tool: 'all_echo', args: { msg: 'a.md' } },
      { type: 'tool.completed', call: 'c1', ok: true, ms: 1 },
      { type: 'run.completed', output: 'From `a.md` and `b.md`', usage },
    ].map((body, i) => JSON.stringify({ ...body, seq: i + 1, at: '2026-01-01T00:00:00.000Z' }));
    await mkdir(join(d.configDir, 'runs', run), { recursive: true });
    await writeFile(join(d.configDir, 'runs', run, 'events.jsonl'), events.join('\n'));
    const detail = async () => (await read(`${RUNS}/${run}`)).data;
    expect(await detail()).not.toHaveProperty('sources');
    await writeAgent(d.dir, 'ask', agentText('ask', 'cite: true\n'));
    const sources = [
      { path: 'a.md', read: true },
      { path: 'b.md', read: false },
    ];
    expect(await detail()).toMatchObject({ id: run, sources });
    await writeAgent(d.dir, 'ask', 'broken');
    expect(await detail()).not.toHaveProperty('sources');
  });

  it('is not found under another agent or with another id', async () => {
    await daemonWith('fake');
    const run = await start('ping');
    const gone = { status: 404, error: { code: 'RUN_NOT_FOUND' } };
    expect(await read(`/agent/all/two/runs/${run}`)).toMatchObject(gone);
    expect(await read(`${RUNS}/run_000000000000/events`)).toMatchObject(gone);
    expect(await read('/agent/all/none/runs')).toMatchObject({
      status: 404,
      error: { code: 'AGENT_NOT_FOUND' },
    });
  });
});
