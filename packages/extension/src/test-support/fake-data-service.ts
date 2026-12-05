import { createServer, type IncomingHttpHeaders, type IncomingMessage } from 'node:http';
import { type AddressInfo } from 'node:net';
import { text } from 'node:stream/consumers';
import { z } from 'zod';
import { errorEnvelope, fail, type Failure } from '../envelope/envelope.js';

// The contract of POST /v1/db/:name/sql (packages/data/src/sql-route.ts), with rows kept in memory by bearer.
const BodySchema = z.strictObject({
  op: z.enum(['all', 'get', 'run', 'batch']),
  sql: z.string().optional(),
  params: z.unknown().optional(),
  steps: z.array(z.strictObject({ sql: z.string(), params: z.unknown().optional() })).optional(),
});

export interface FakeDataService {
  url: string;
  key: string;
  seen: { path: string; headers: IncomingHttpHeaders; body: string }[];
  refuse(failure: Failure | undefined): void;
  close(): Promise<void>;
}

const answer = (rows: unknown[], call: z.infer<typeof BodySchema>): unknown => {
  if (call.op === 'all') return rows;
  if (call.op === 'get') return rows[0] ?? null;
  const steps = call.op === 'batch' ? (call.steps ?? []) : [call];
  for (const s of steps) rows.push({ sql: s.sql, params: s.params ?? null });
  return call.op === 'run' ? { changes: 1, lastInsertRowid: rows.length } : null;
};

const listen = async (reply: (req: IncomingMessage) => Promise<unknown>) => {
  const server = createServer((req, res) => {
    const send = (status: number, body: unknown) =>
      res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
    reply(req).then(
      (body) => send(200, body),
      (err: Failure) => send(err.status ?? 500, errorEnvelope(err, 'agcid-1'))
    );
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address() as AddressInfo;
  const close = () =>
    new Promise<void>((done) => (server.close(() => done()), server.closeAllConnections()));
  return { url: `http://127.0.0.1:${port}`, close };
};

// The order of the service: the key before the body, the body before the user token.
const replyOf = (
  key: string,
  seen: FakeDataService['seen'],
  refusal: () => Failure | undefined
) => {
  const byUser = new Map<string, unknown[]>();
  return async (req: IncomingMessage) => {
    if (req.headers['x-agentage-service'] !== key)
      throw fail('UNAUTHORIZED', 'Needs a service key');
    const body = await text(req);
    seen.push({ path: req.url ?? '', headers: req.headers, body });
    const call = BodySchema.safeParse(JSON.parse(body));
    if (!call.success) throw fail('VALIDATION_ERROR', 'Not a SQL call');
    const user = /^Bearer (\S+)$/.exec(req.headers.authorization ?? '')?.[1];
    if (!user) throw fail('UNAUTHORIZED', 'Needs a user token');
    const refused = refusal();
    if (refused) throw refused;
    const rows = byUser.get(user) ?? [];
    byUser.set(user, rows);
    return { success: true, data: answer(rows, call.data) };
  };
};

export const fakeDataService = async (key = 'ab'.repeat(16)): Promise<FakeDataService> => {
  const seen: FakeDataService['seen'] = [];
  let refusal: Failure | undefined;
  const server = await listen(replyOf(key, seen, () => refusal));
  return { ...server, key, seen, refuse: (failure) => void (refusal = failure) };
};
