import { type Response } from 'express';
import { isFinalEvent, type RunEvent } from './run-event.schema.js';
import { type AgentRunner } from './runner.types.js';

const HEARTBEAT_MS = 25_000;

const frameOf = (event: RunEvent): string =>
  `id: ${event.seq}\nevent: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;

// The events of a run after `after`, up to its final one; a client that leaves does not cancel it.
export const streamRun = async (
  runner: AgentRunner,
  run: string,
  res: Response,
  after = 0
): Promise<void> => {
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
  res.flushHeaders();
  const send = (event: RunEvent) => {
    if (res.writableEnded || res.destroyed) return;
    res.write(frameOf(event));
    if (isFinalEvent(event)) res.end();
  };
  const beat = setInterval(() => res.write(': beat\n\n'), HEARTBEAT_MS).unref();
  let close = () => undefined as void;
  res.on('close', () => {
    clearInterval(beat);
    close();
  });
  const events = await runner.subscribe(run, send, after);
  close = events.close;
  if (!events.live && !res.writableEnded) res.end();
  if (res.destroyed) close();
};
