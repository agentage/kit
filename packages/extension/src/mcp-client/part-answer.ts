import { type IncomingMessage } from 'node:http';

// aborted: the signal of the caller; unreachable: no connection, or one cut before the answer ended.
export type PartFailureKind =
  'timeout' | 'too_large' | 'refused' | 'bad_answer' | 'unreachable' | 'aborted';

export class PartError extends Error {
  constructor(
    readonly kind: PartFailureKind,
    // Of a refusal: the scope that the token lacks.
    readonly scope?: string
  ) {
    super(kind);
  }
}

// The JSON-RPC error of a part, every field as it was sent.
export interface PartRpcError {
  code: number;
  message: string;
  [field: string]: unknown;
}

export type PartMessage = { result: Record<string, unknown> } | { error: PartRpcError };

export const REQUEST_ID = 1;

type Chunks = AsyncIterable<string>;

export const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

// Counts what arrives: a content-length header can be missing or wrong.
async function* limited(res: IncomingMessage, maxBytes: number): AsyncGenerator<string> {
  const decoder = new TextDecoder();
  let received = 0;
  for await (const chunk of res as AsyncIterable<Buffer>) {
    received += chunk.length;
    if (received > maxBytes) throw new PartError('too_large');
    yield decoder.decode(chunk, { stream: true });
  }
}

// Not node:readline: it also ends a line at U+2028, which JSON may hold as it is.
async function* linesOf(chunks: Chunks): AsyncGenerator<string> {
  let rest = '';
  let afterCr = false;
  for await (const chunk of chunks) {
    if (chunk === '') continue;
    // A CRLF cut between two chunks is one line end.
    const text = afterCr && chunk.startsWith('\n') ? chunk.slice(1) : chunk;
    afterCr = chunk.endsWith('\r');
    const [first = '', ...more] = text.split(/\r\n|\r|\n/);
    rest += first;
    for (const line of more) {
      yield rest;
      rest = line;
    }
  }
}

// The data of each event; an event with no data (a priming event) is none.
async function* eventsOf(chunks: Chunks): AsyncGenerator<string> {
  let data: string[] = [];
  for await (const line of linesOf(chunks)) {
    if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
    if (line !== '') continue;
    const event = data.join('\n');
    data = [];
    if (event !== '') yield event;
  }
}

const isAnswer = (message: unknown): message is Record<string, unknown> =>
  isObject(message) && message['id'] === REQUEST_ID && !('method' in message);

const fromJson = async (chunks: Chunks): Promise<unknown> => {
  let text = '';
  for await (const chunk of chunks) text += chunk;
  return JSON.parse(text) as unknown;
};

// Stops at the answer: notifications can come before it, and the stream can stay open after it.
const fromEvents = async (chunks: Chunks): Promise<unknown> => {
  for await (const event of eventsOf(chunks)) {
    const message = JSON.parse(event) as unknown;
    if (isAnswer(message)) return message;
  }
  return undefined;
};

const READERS = new Map([
  ['application/json', fromJson],
  ['text/event-stream', fromEvents],
]);

const isRpcError = (error: unknown): error is PartRpcError =>
  isObject(error) && typeof error['code'] === 'number' && typeof error['message'] === 'string';

// Only the words of a scope: nothing else of a refusal reaches the client.
const LACKS = /^Bearer error="insufficient_scope", scope="([a-z][a-z0-9-]*:(?:read|write|admin))"$/;

const messageOf = (answer: unknown, status: number): PartMessage => {
  if (!isAnswer(answer)) throw new PartError('bad_answer');
  const { error, result } = answer;
  if (isRpcError(error)) return { error };
  if (status === 200 && error === undefined && isObject(result)) return { result };
  throw new PartError('bad_answer');
};

// The JSON-RPC answer of a part, checked only: what is in it stays as it was sent.
export const readPartAnswer = async (
  res: IncomingMessage,
  maxBytes: number
): Promise<PartMessage> => {
  const { statusCode: status = 0, headers } = res;
  if (status === 401 || status === 403)
    throw new PartError('refused', LACKS.exec(headers['www-authenticate'] ?? '')?.[1]);
  const type = headers['content-type']?.split(';')[0]?.trim().toLowerCase() ?? '';
  const read = READERS.get(type);
  // An MCP endpoint does not move: a redirect is refused, whatever its body.
  if (!read || (status >= 300 && status < 400)) throw new PartError('bad_answer');
  const answer = await read(limited(res, maxBytes)).catch((err: unknown) => {
    throw err instanceof SyntaxError ? new PartError('bad_answer') : err;
  });
  return messageOf(answer, status);
};
