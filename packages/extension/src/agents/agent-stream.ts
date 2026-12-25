import { type Response } from 'express';
import { isFinalEvent, type RunEvent } from './run-event.schema.js';
import { type LiveRunner } from './agent-routes.types.js';
import { type RunStore } from './runner.types.js';

const HEARTBEAT_MS = 25_000;

const frameOf = (event: RunEvent): string =>
  `id: ${event.seq}\nevent: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;

// The events of a run after `after`, up to its final one; a client that leaves does not cancel it.
export const streamRun = async (
  { runner, store }: { runner: LiveRunner; store: RunStore },
  run: string,
  res: Response,
  after = 0
): Promise<void> => {
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
  // A proxy can hold the headers until the first bytes of the body.
  res.write(': open\n\n');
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
  // No await between the two calls, so a live run cannot end between them.
  if (runner.handle(run)) close = (await runner.subscribe(run, send, after)).close;
  else {
    (await store.read(run))?.events.filter(({ seq }) => seq > after).forEach(send);
    if (!res.writableEnded) res.end();
  }
  if (res.destroyed) close();
};
