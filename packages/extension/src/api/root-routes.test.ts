import { afterEach, describe, expect, it } from 'vitest';
import { createTestContext } from '../context/test-context.js';
import { ErrorEnvelopeSchema } from '../envelope/envelope.schema.js';
import { download } from './download.js';
import { createRootRouteRegistry, ROOT_ROUTE_OWN, type RootRouteSpec } from './root-routes.js';
import { createRouteRegistry, type ApiContext } from './routes.js';
import { startTestServer, type TestServer } from '../testing/test-server.js';

const create = ({ route, rootRoute }: ApiContext) => {
  route('get', '/echo', { summary: 'Echo' }, () => ({ msg: 'hi' }));
  rootRoute('/llms.txt', { summary: 'LLM index', produces: 'text/plain' }, () =>
    download('# Docs\n\nAll of it.\n')
  );
  rootRoute('/connect.md', { summary: 'Connect page as markdown', produces: 'text/markdown' }, () =>
    download('# Connect\n')
  );
  rootRoute('/robots.json', { summary: 'Robots as JSON', produces: 'application/json' }, () =>
    download(JSON.stringify({ allow: '/' }))
  );
  rootRoute('/page.html', { summary: 'A page', produces: 'text/plain' }, () =>
    download('<h1>hi</h1>', { contentType: 'text/html' })
  );
};

let server: TestServer | undefined;
afterEach(async () => server?.close());
const start = async () => (server = await startTestServer({ create }));

const spec = (summary = 'Say it'): RootRouteSpec => ({ summary, produces: 'text/plain' });

describe('ctx.rootRoute', () => {
  it('refuses a path that does not start with /', () => {
    const { rootRoute } = createRootRouteRegistry();
    expect(() => rootRoute('llms.txt', spec(), () => download('x'))).toThrow(/starts with \//);
    expect(() => rootRoute('', spec(), () => download('x'))).toThrow(/starts with \//);
  });

  it('refuses a reserved first segment', () => {
    const { rootRoute } = createRootRouteRegistry();
    for (const own of ROOT_ROUTE_OWN)
      expect(() => rootRoute(`/${own}/x.txt`, spec(), () => download('x'))).toThrow(
        `/${own} is a reserved first segment`
      );
  });

  it('refuses a path that is not an exact literal segment list', () => {
    const { rootRoute } = createRootRouteRegistry();
    expect(() => rootRoute('/docs/{slug}.md', spec(), () => download('x'))).toThrow(
      /exact and literal/
    );
    expect(() => rootRoute('/docs/:slug.md', spec(), () => download('x'))).toThrow(
      /exact and literal/
    );
    expect(() => rootRoute('/docs/*', spec(), () => download('x'))).toThrow(/exact and literal/);
    expect(() => rootRoute('/Docs', spec(), () => download('x'))).toThrow(/exact and literal/);
    expect(() => rootRoute('/a//b.txt', spec(), () => download('x'))).toThrow(/exact and literal/);
    expect(() => rootRoute('/llms.txt/', spec(), () => download('x'))).toThrow(/exact and literal/);
  });

  it('refuses a path registered twice', () => {
    const { rootRoute } = createRootRouteRegistry();
    rootRoute('/llms.txt', spec(), () => download('x'));
    expect(() => rootRoute('/llms.txt', spec('Again'), () => download('y'))).toThrow(/twice/);
  });

  it('refuses no summary and a produces that is not a media type', () => {
    const { rootRoute } = createRootRouteRegistry();
    expect(() =>
      rootRoute('/a.txt', { summary: '', produces: 'text/plain' }, () => download('x'))
    ).toThrow(/summary/);
    expect(() =>
      rootRoute('/a.txt', { summary: 'S', produces: 'plain' }, () => download('x'))
    ).toThrow(/media type/);
  });

  it('keeps the declared routes in order', () => {
    const { rootRoute, rootRoutes } = createRootRouteRegistry();
    rootRoute('/a.txt', spec('A'), () => download('a'));
    rootRoute('/b.txt', spec('B'), () => download('b'));
    expect(rootRoutes.map((r) => [r.path, r.spec.summary])).toEqual([
      ['/a.txt', 'A'],
      ['/b.txt', 'B'],
    ]);
  });

  it('a test context counts as an ApiContext and carries the root route registry', () => {
    const ctx = createTestContext();
    const registry = createRouteRegistry();
    const full: ApiContext = { ...ctx, ...registry };
    full.rootRoute('/x.txt', spec('X'), () => download('x'));
    expect(registry.rootRoutes.map((r) => r.path)).toEqual(['/x.txt']);
  });
});

describe('the root routes of the api app', () => {
  it('answers a declared path with its body and media type, no envelope', async () => {
    await start();
    const text = await server!.fetch('/llms.txt');
    expect(text.status).toBe(200);
    expect(text.headers.get('content-type')).toBe('text/plain; charset=utf-8');
    expect(await text.text()).toBe('# Docs\n\nAll of it.\n');
    const markdown = await server!.fetch('/connect.md');
    expect(markdown.headers.get('content-type')).toBe('text/markdown; charset=utf-8');
    const json = await server!.fetch('/robots.json');
    expect(json.headers.get('content-type')).toBe('application/json');
    expect(await json.json()).toEqual({ allow: '/' });
  });

  it('adds the charset to an own text contentType too', async () => {
    await start();
    const page = await server!.fetch('/page.html');
    expect(page.headers.get('content-type')).toBe('text/html; charset=utf-8');
    expect(await page.text()).toBe('<h1>hi</h1>');
  });

  it('answers HEAD as GET with no body', async () => {
    await start();
    const head = await server!.fetch('/llms.txt', { method: 'HEAD' });
    expect(head.status).toBe(200);
    expect(head.headers.get('content-type')).toBe('text/plain; charset=utf-8');
    expect(await head.text()).toBe('');
  });

  it('refuses POST and an undeclared path with the 404 envelope', async () => {
    await start();
    const post = ErrorEnvelopeSchema.parse(
      await (await server!.fetch('/llms.txt', { method: 'POST' })).json()
    );
    expect(post.error.code).toBe('NOT_FOUND');
    const miss = ErrorEnvelopeSchema.parse(await (await server!.fetch('/sitemap.xml')).json());
    expect(miss.error.code).toBe('NOT_FOUND');
  });

  it('leaves the api routes, /health and /.well-known as they were', async () => {
    await start();
    expect(await (await server!.fetch('/api/test/echo')).json()).toEqual({
      success: true,
      data: { msg: 'hi' },
    });
    expect((await server!.fetch('/health')).status).toBe(200);
    expect((await server!.fetch('/.well-known/agentage-extension.json')).status).toBe(200);
  });
});
