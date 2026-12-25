import express from 'express';
import { expect, it } from 'vitest';
import {
  type AgentEngine,
  createMemoryRunStore,
  createRunner,
  type RunResult,
} from '@agentage/extension/agents';
import { startOn } from '@agentage/extension/internal';
import { agentRoutes } from './agent-routes.js';
import { eventsOf } from './test-support/agent-package.js';

const usage = { turns: 1, toolCalls: 0, toolErrors: 0, tokensIn: 0, tokensOut: 0, credits: 0 };

// Asks one question and completes with its answer.
const asking: AgentEngine = {
  start: async (_spec, emit) => {
    const { promise, resolve } = Promise.withResolvers<RunResult>();
    emit({ type: 'input.required', request: 'q1', kind: 'question' });
    const answer = async (_request: string, output: string) =>
      resolve({ status: 'completed', output, usage });
    return { answer, cancel: async () => undefined, done: promise };
  },
};

const tier = { cite: false, cloud: false, writes: 'none', model: 'fast' } as const;
const surface = { cli: true, panel: false, tool: false };
const limits = { turns: 2, seconds: 30, credits: 1 };
const extension = { id: 'one', version: '1.0.0' };
const named = { name: 'ask', title: 'T', description: 'D', tools: [], prompt: 'P', hash: 'h' };

it('passes an answer to the run that waits for it, once', async () => {
  const store = createMemoryRunStore();
  const runner = createRunner({ engine: asking, store });
  const { run } = await runner.start({
    agent: { ...named, ...tier, surface, limits, extension },
    input: {},
    tools: { kind: 'handlers', tools: [] },
    model: { provider: 'fake', name: 'asking' },
    limits,
    workDir: '/work',
  });
  const unused = () => Promise.reject(new Error('unused'));
  const idle = { start: unused, engine: unused, stop: async () => undefined };
  const routes = agentRoutes(new Map(), { runner, store, notes: new Map(), ...idle });
  const server = await startOn(express().use(routes));
  const at = `${server.url}/agent/one/ask/runs/${run}`;
  const answer = (request: string) =>
    fetch(`${at}/input`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ request, value: 'yes' }),
    }).then(({ status }) => status);
  const events = fetch(`${at}/events`).then((res) => res.text());
  expect([await answer('other'), await answer('q1'), await answer('q1')]).toEqual([409, 200, 409]);
  expect(eventsOf(await events).at(-1)).toMatchObject({
    event: 'run.completed',
    data: { output: 'yes' },
  });
  await server.close();
});
