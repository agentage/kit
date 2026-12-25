import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  type AgentDaemon,
  agentText,
  eventsOf,
  RUNS,
  startAgentDaemon,
  writeAgent,
} from './test-support/agent-package.js';

let d: AgentDaemon | undefined;
beforeEach(() => void vi.spyOn(process.stderr, 'write').mockImplementation(() => true));
afterEach(async () => {
  await d?.daemon.stop();
  d = undefined;
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const daemonWith = async (engine: string) => {
  vi.stubEnv('AGENTAGE_AGENT_ENGINE', engine);
  return (d = await startAgentDaemon());
};
const INPUT = { input: { question: 'ping' } };
interface Answer {
  error: { code: string; message: string };
}
const answerOf = async (res: Response) => [res.status, (await res.json()) as Answer] as const;

describe('a run on the daemon', () => {
  it('streams from run.started to run.completed; the tool gets the question', async () => {
    const { send } = await daemonWith('fake');
    const res = await send(RUNS, { ...INPUT, stream: true });
    expect([res.status, res.headers.get('content-type')]).toEqual([200, 'text/event-stream']);
    const events = eventsOf(await res.text());
    const types = events.map(({ event }) => event);
    expect(types.filter((type) => type !== 'usage')).toEqual([
      'run.started',
      'tool.started',
      'tool.completed',
      'message',
      'run.completed',
    ]);
    expect(types.filter((type) => type === 'usage')).toHaveLength(1);
    expect(events.map(({ id }) => id)).toEqual(events.map((_, i) => i + 1));
    const dataOf = (type: string) => events.find(({ event }) => event === type)?.data;
    expect(dataOf('run.started')).toMatchObject({ agent: 'all/ask', version: '1.0.0' });
    expect(dataOf('tool.started')).toMatchObject({ tool: 'all_echo', args: { msg: 'ping' } });
    expect(dataOf('run.completed')?.['output']).toContain('pong ping');
  });

  it('ends with run.expired at a limit of the file', async () => {
    const { stream } = await daemonWith('fake-loop');
    expect((await stream()).at(-1)).toMatchObject({
      event: 'run.expired',
      data: { limit: 'turns' },
    });
  });

  it('goes on when the client leaves the stream', async () => {
    const { send, dir } = await daemonWith('fake-loop');
    await writeAgent(dir, 'ask', agentText('ask').replace('turns: 2', 'turns: 50'));
    const key = { 'idempotency-key': 'left' };
    const res = await send(RUNS, { ...INPUT, stream: true }, key);
    const reader = res.body?.getReader();
    expect(new TextDecoder().decode((await reader?.read())?.value)).toContain('run.started');
    await reader?.cancel();
    const again = await send(RUNS, { ...INPUT, stream: true }, key);
    const events = eventsOf(await again.text());
    expect(events.filter(({ event }) => event === 'run.started')).toHaveLength(1);
    expect(events.at(-1)).toMatchObject({
      event: 'run.expired',
      data: { limit: 'turns', usage: { turns: 50 } },
    });
  });

  it('answers 201 with the run; the same key gives the same run, another key a new one', async () => {
    const { send } = await daemonWith('fake');
    const start = async (key: string) => {
      const res = await send(RUNS, { ...INPUT, session: 's1' }, { 'idempotency-key': key });
      expect(res.status).toBe(201);
      return ((await res.json()) as { data: { id: string } }).data;
    };
    const [one, same, other] = await Promise.all([start('a'), start('a'), start('b')]);
    expect(one).toMatchObject({ agent: 'all/ask', version: '1.0.0', session: 's1' });
    expect(one).toHaveProperty('status');
    expect(same.id).toBe(one.id);
    expect(other.id).not.toBe(one.id);
  });

  it('reads the file at each start: an edited prompt gives another hash', async () => {
    const { stream, dir } = await daemonWith('fake');
    const [before] = await stream();
    await writeAgent(dir, 'ask', agentText('ask', '', 'Another prompt.'));
    const [after] = await stream();
    expect(after?.data['hash']).toMatch(/^sha256:/);
    expect(after?.data['hash']).not.toBe(before?.data['hash']);
  });

  it('ends an open run with run.cancelled when the daemon stops', async () => {
    const { send, dir, daemon } = await daemonWith('fake-loop');
    await writeAgent(dir, 'ask', agentText('ask').replace('turns: 2', 'turns: 50, seconds: 600'));
    const res = await send(RUNS, { ...INPUT, stream: true });
    const text = res.text();
    await daemon.stop();
    expect(await text).toContain('event: run.cancelled');
  });
});

describe('a refusal of the agent paths', () => {
  it('names an unknown extension, an unknown agent and a bad body', async () => {
    const { send } = await daemonWith('fake');
    const code = async (path: string, body?: unknown) => {
      const [status, { error }] = await answerOf(await send(path, body));
      return [status, error.code];
    };
    expect(await code('/agent/none')).toEqual([404, 'AGENT_NOT_FOUND']);
    expect(await code('/agent/none/ask/runs', INPUT)).toEqual([404, 'AGENT_NOT_FOUND']);
    expect(await code('/agent/all/none/runs', INPUT)).toEqual([404, 'AGENT_NOT_FOUND']);
    expect(await code(RUNS, { input: 'ping' })).toEqual([400, 'VALIDATION_ERROR']);
    expect(await code(RUNS, 'ping')).toEqual([400, 'VALIDATION_ERROR']);
    expect(await code('/agent/all/ask/none')).toEqual([404, 'NOT_FOUND']);
  });

  it.each([
    ['does not parse', agentText('bad', 'model: huge\n'), /model/],
    ['has the map form', agentText('bad').replace('[echo]', '{ all: [echo] }'), /map/],
    ['writes', agentText('bad', 'writes: { folders: [inbox/], max: 1 }\n'), /writes/],
  ])('is AGENT_REFUSED with the reason when the file %s', async (_name, text, reason) => {
    const { send, dir } = await daemonWith('fake');
    await writeAgent(dir, 'bad', text);
    const [status, body] = await answerOf(await send('/agent/all/bad/runs', INPUT));
    expect([status, body.error.code]).toEqual([409, 'AGENT_REFUSED']);
    expect(body.error.message).toMatch(reason);
  });

  it.each([
    ['', 'npm install @microsoft/copilot-sdk@2.0.16'],
    ['none', 'AGENTAGE_AGENT_ENGINE is not copilot'],
  ])('is ENGINE_UNAVAILABLE with the engine "%s"', async (engine, problem) => {
    const { send } = await daemonWith(engine);
    const [status, body] = await answerOf(await send(RUNS, INPUT));
    expect([status, body.error.code]).toEqual([503, 'ENGINE_UNAVAILABLE']);
    expect(body.error.message).toContain(problem);
    const [, rows] = await answerOf(await send('/agent/all'));
    expect(rows).toMatchObject({
      data: [{ id: 'all/ask', tools: ['all_echo'] }],
      meta: { engine: { provider: 'copilot', ready: false, problem: body.error.message } },
    });
  });

  it('comes from the guards of the daemon for another site or another app', async () => {
    const { send } = await daemonWith('fake');
    const origin = await send(RUNS, INPUT, { origin: 'https://example.com' });
    const app = await send(RUNS, INPUT, { 'x-agentage-app': 'other' });
    expect([origin.status, app.status]).toEqual([403, 403]);
  });
});
