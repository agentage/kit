import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { read } from '../test-support/combine-setup.js';
import { entryOfDocument } from './combine-answers.js';
import { DiscoveryDocumentSchema, ExtensionRecordSchema } from './discovery.schema.js';
import { HostDocumentSchema, type HostDocument } from './host-document.schema.js';

const GOLDEN = join(import.meta.dirname, '..', 'test-support', 'combine', 'combined.golden.json');

const golden = async (): Promise<HostDocument> =>
  (JSON.parse(await readFile(GOLDEN, 'utf8')) as { document: HostDocument }).document;

const refused = (doc: unknown) => HostDocumentSchema.safeParse(doc).success === false;

describe('host document schema', () => {
  it('takes the combined document of the golden file', async () => {
    const doc = await golden();
    expect(HostDocumentSchema.parse(doc)).toEqual(doc);
    expect(HostDocumentSchema.parse({ host: 'local', kind: 'local', extensions: [] })).toBeTruthy();
  });

  it('refuses the shell as an extension row: the shell is a top-level key only', async () => {
    const doc = await golden();
    const row = { id: 'dashboard', version: '0.2.0', parts: [], expose: {}, state: 'running' };
    const asRow = { ...row, package: '@agentage/shell-dashboard' };
    expect(refused({ ...doc, extensions: [...doc.extensions, asRow] })).toBe(true);
    const nested = doc.extensions.map((e) => ({ ...e, shell: doc.shell }));
    expect(refused({ ...doc, extensions: nested })).toBe(true);
    expect(refused({ ...doc, shell: { ...doc.shell, title: 'agentage' } })).toBe(true);
  });

  it('refuses two entries of one id', async () => {
    const doc = await golden();
    expect(refused({ ...doc, extensions: [...doc.extensions, doc.extensions[0]] })).toBe(true);
  });

  it('refuses a document with no kind, or a kind it does not know', async () => {
    const doc = await golden();
    expect(refused({ ...doc, kind: undefined })).toBe(true);
    expect(refused({ ...doc, kind: 'desktop' })).toBe(true);
  });

  it('refuses an entry whose app, openapi or tools name another id, or an app it does not serve', async () => {
    const doc = await golden();
    const [probe] = doc.extensions;
    const bad = (entry: object) => refused({ ...doc, extensions: [{ ...probe, ...entry }] });
    expect(bad({})).toBe(false);
    expect(bad({ parts: ['api', 'mcp'] })).toBe(true);
    expect(bad({ openapi: '/api/other/openapi.json' })).toBe(true);
    expect(bad({ tools: [{ name: 'other_echo', scope: 'other:read' }] })).toBe(true);
    const ask = { name: 'ask', title: 'Ask', description: 'Asks', tools: [], model: 'fast' };
    const surface = { cli: true, panel: false, tool: false };
    const agent = { ...ask, id: 'probe/ask', surface, hash: `sha256:${'a'.repeat(64)}` };
    expect(bad({ agents: [agent] })).toBe(false);
    expect(bad({ agents: [{ ...agent, id: 'other/ask' }] })).toBe(true);
    // A later key does not break a reader, and it goes no further.
    const later = { ...doc, extensions: [{ ...probe, agents: [{ ...agent, prompt: 'x' }] }] };
    expect(HostDocumentSchema.parse(later).extensions[0]?.agents?.[0]).toEqual({
      ...agent,
      writes: false,
      cloud: false,
    });
    expect(bad({ state: 'gone' })).toBe(true);
    expect(bad({ expose: { app: 'internal' } })).toBe(true);
  });

  it('takes an optional description of an extension and of a tool, 300 characters at most', async () => {
    const doc = await golden();
    const [probe] = doc.extensions;
    const row = (description: unknown) => ({
      ...probe,
      description,
      tools: [{ name: 'probe_echo', scope: 'probe:read', description }],
    });
    const taken = { ...doc, extensions: [row('Echoes')] };
    expect(HostDocumentSchema.parse(taken)).toEqual(taken);
    for (const bad of ['', 'x'.repeat(301), 7])
      expect(refused({ ...doc, extensions: [row(bad)] })).toBe(true);
  });

  it('gives the descriptions of a served document to the host entry, never to a build record', async () => {
    const tools = [{ name: 'probe_echo', scope: 'probe:read', description: 'Echoes' }];
    const served = { ...(await read('probe.json')), description: 'A probe', tools };
    const entry = entryOfDocument(DiscoveryDocumentSchema.parse(served));
    expect(entry).toMatchObject({ description: 'A probe', tools });
    expect(
      entryOfDocument(DiscoveryDocumentSchema.parse(await read('probe.json')))
    ).not.toHaveProperty('description');
    const parts = { api: { image: `ghcr.io/agentage/probe-api@sha256:${'d'.repeat(64)}` } };
    const { id, version, commit, buildTime } = DiscoveryDocumentSchema.parse(served);
    const record = { id, version, commit, buildTime, parts };
    expect(ExtensionRecordSchema.safeParse(record).success).toBe(true);
    expect(ExtensionRecordSchema.safeParse({ ...record, tools }).success).toBe(false);
    expect(ExtensionRecordSchema.safeParse({ ...record, description: 'A' }).success).toBe(false);
  });

  it('takes its tool rule from the discovery document; the build record keeps what it takes', async () => {
    const tools = [{ name: 'other_x', scope: 'public' }];
    const probe = { ...(await read('probe.json')), tools };
    expect(DiscoveryDocumentSchema.safeParse(probe).error?.issues[0]?.message).toBe(
      'every tool is {id}_{name}'
    );
    const served = new Set(['host', 'serves', 'app']);
    const record = Object.fromEntries(Object.entries(probe).filter(([key]) => !served.has(key)));
    const parts = { api: { image: `ghcr.io/agentage/probe-api@sha256:${'d'.repeat(64)}` } };
    expect(ExtensionRecordSchema.safeParse({ ...record, parts }).success).toBe(true);
  });

  it('takes an optional program line (version and full commit); refuses any other shape', async () => {
    const doc = await golden();
    const program = { version: '0.2.3', commit: 'c'.repeat(40) };
    expect(HostDocumentSchema.parse({ ...doc, program }).program).toEqual(program);
    expect(refused({ ...doc, program: { ...program, commit: 'abcdef1' } })).toBe(true);
    expect(refused({ ...doc, program: { ...program, version: 'latest' } })).toBe(true);
    expect(refused({ ...doc, program: { version: '0.2.3' } })).toBe(true);
    expect(refused({ ...doc, program: { ...program, image: 'x' } })).toBe(true);
  });

  it('takes primary when its row has a public app part; refuses the rest', async () => {
    const row = (id: string, app = false, state = 'running') => ({
      id,
      version: '0.1.0',
      parts: [],
      expose: app ? { app: 'public' } : {},
      state,
    });
    const doc = { host: 'apps', kind: 'cloud', primary: 'docs', extensions: [row('docs', true)] };
    expect(HostDocumentSchema.parse(doc).primary).toBe('docs');
    expect(refused({ ...doc, extensions: [row('docs')] })).toBe(true);
    expect(refused({ ...doc, extensions: [row('docs', true, 'disabled')] })).toBe(true);
    expect(refused({ ...doc, primary: 'other' })).toBe(true);
    expect(refused({ ...doc, primary: 'Docs' })).toBe(true);
    expect(
      HostDocumentSchema.parse({ host: 'apps', kind: 'cloud', extensions: [row('docs', true)] })
    ).not.toHaveProperty('primary');
  });
});
