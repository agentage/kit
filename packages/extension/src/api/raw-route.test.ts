import { gzipSync } from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { startTestServer, type TestServer } from '../testing/test-server.js';
import { generatedOpenapi } from './openapi-doc.js';
import { createRouteRegistry, type ApiContext } from './routes.js';
import { type ApiAppOptions } from '../server/app.js';
import { verifySignature } from './signature.js';

const secret = "It's a Secret to Everybody";
const signature = 'sha256=757107ea0eb2509fc211221cce984b8a37570b6d7586c22c46f4379c8b043e17';

const create = ({ route }: ApiContext) => {
  route('post', '/hook', { summary: 'Hook', scope: 'public', raw: true }, (req) => ({
    valid: verifySignature({ secret, rawBody: req.rawBody, signature: req.header('x-sig') }),
    size: req.rawBody.length,
  }));
  route('post', '/plain', { summary: 'Plain', input: z.object({ a: z.number() }) }, (req) => ({
    a: req.input.a,
    raw: req.rawBody.length,
  }));
};

let server: TestServer | undefined;
afterEach(async () => {
  await server?.close();
  server = undefined;
});

const send = async (path: string, body: string | Buffer, headers: Record<string, string> = {}) => {
  server ??= await startTestServer({ create });
  return server.fetch(path, { method: 'POST', body, headers });
};

type Body = { data: { valid?: boolean }; error: { code: string } };
const bodyOf = async (res: Response) => (await res.json()) as Body;

describe('raw route', () => {
  it('hands the exact bytes, also under a JSON content type', async () => {
    const res = await send('/api/test/hook', 'Hello, World!', {
      'content-type': 'application/json',
      'x-sig': signature,
    });
    expect((await bodyOf(res)).data).toEqual({ valid: true, size: 13 });
  });

  it('shows a wrong signature, a missing header and a changed byte as invalid', async () => {
    const wrong = await send('/api/test/hook', 'Hello, World!', { 'x-sig': 'sha256=00' });
    expect((await bodyOf(wrong)).data.valid).toBe(false);
    const missing = await send('/api/test/hook', 'Hello, World!');
    expect((await bodyOf(missing)).data.valid).toBe(false);
    const changed = await send('/api/test/hook', 'Hello, World?', { 'x-sig': signature });
    expect((await bodyOf(changed)).data.valid).toBe(false);
  });

  it('refuses a body over 1 MB with PAYLOAD_TOO_LARGE', async () => {
    const res = await send('/api/test/hook', Buffer.alloc(1024 * 1024 + 1, 'a'));
    expect(res.status).toBe(413);
    expect((await bodyOf(res)).error.code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('leaves a normal route as before: parsed input, empty rawBody, 400 on a bad body', async () => {
    const json = { 'content-type': 'application/json' };
    const ok = await send('/api/test/plain', '{"a":1}', json);
    expect((await bodyOf(ok)).data).toEqual({ a: 1, raw: 0 });
    const bad = await send('/api/test/plain', '{"a":"x"}', json);
    expect(bad.status).toBe(400);
  });
});

describe('raw route encoding', () => {
  it('refuses a compressed body: the signature covers the wire bytes', async () => {
    const res = await send('/api/test/hook', gzipSync('Hello, World!'), {
      'content-encoding': 'gzip',
      'x-sig': signature,
    });
    expect(res.status).toBe(400);
    expect((await bodyOf(res)).error.code).toBe('VALIDATION_ERROR');
  });
});

describe('raw route contract', () => {
  const pkg = { version: '1.0.0', agentage: { id: 'test' } } as never;

  it('documents an octet-stream request body', () => {
    const { route, routes } = createRouteRegistry();
    route('post', '/hook', { summary: 'Hook', scope: 'public', raw: true }, () => 1);
    const doc = generatedOpenapi(pkg, routes) as { paths: Record<string, never> };
    expect(JSON.stringify(doc.paths)).toContain('"application/octet-stream"');
  });

  it('refuses raw with input or on a get', () => {
    const { route } = createRouteRegistry();
    const input = z.object({});
    expect(() => route('post', '/a', { summary: 'A', raw: true, input }, () => 1)).toThrow(/raw/);
    expect(() => route('get', '/b', { summary: 'B', raw: true }, () => 1)).toThrow(/raw/);
  });

  it('lists a route only with its spec, so a raw route is never parsed as JSON', () => {
    const ok: ApiAppOptions['routes'] = [{ method: 'post', path: '/hook', spec: { raw: true } }];
    // @ts-expect-error a route entry with no spec is refused by the type
    const bad: ApiAppOptions['routes'] = [{ method: 'post', path: '/hook' }];
    expect([ok, bad]).toHaveLength(2);
  });
});
