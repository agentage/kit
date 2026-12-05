import { type Response } from 'express';
import * as kit from '@agentage/extension/internal';
import { encodeValue } from './encoding.js';

export type ReplyGate = (bytes: number) => Promise<() => void>;

// Replies are built one at a time past the limit: a big one waits, it is never refused.
export const createReplyGate = (limit: number): ReplyGate => {
  let used = 0;
  let waiting: (() => void)[] = [];
  return async (bytes) => {
    while (used > 0 && used + bytes > limit) await new Promise<void>((go) => waiting.push(go));
    used += bytes;
    let freed = false;
    return () => {
      if (freed) return;
      [freed, used] = [true, used - bytes];
      const wake = waiting;
      waiting = [];
      wake.forEach((go) => go());
    };
  };
};

export const sendValue = async (res: Response, gate: ReplyGate, value: unknown): Promise<void> => {
  const free = await gate(kit.sizeOf(value));
  if (res.closed) return free();
  res.once('close', free);
  res.set('Cache-Control', 'no-store').json(kit.ok(encodeValue(value ?? null)));
};
