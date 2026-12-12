import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { appRowIn } from '../host/app-bundle.js';
import { API_MANIFEST, DIGEST, json, SHA, tempDir } from '../test-support/packages.js';
import { discoveryDocument, recordOf, validateRecord } from '../discovery/discovery.js';
import { DiscoveryDocumentSchema } from '../discovery/discovery.schema.js';
import { entryOfDocument } from '../discovery/combine-answers.js';
import { ExtensionEntrySchema } from '../discovery/host-document.schema.js';
import { PackageSchema } from './manifest.schema.js';
import { EXTENSION_COLORS } from './primitives.schema.js';

const withLook = (look: Record<string, unknown>) => ({
  ...API_MANIFEST,
  agentage: { ...API_MANIFEST.agentage, ...look },
});

const BUILD = { commit: SHA, buildTime: '2026-11-03T20:00:00Z' };
const IMAGE = `ghcr.io/agentage/probe-api@${DIGEST}`;
const ok = (value: unknown) => PackageSchema.safeParse(value).success;

describe('the look of an extension: icon and color', () => {
  it('takes an icon and a color, with or without an app part', () => {
    expect(ok(withLook({ icon: 'radar', color: 'violet' }))).toBe(true);
    expect(ok(withLook({ icon: 'radar' }))).toBe(true);
    expect(ok(withLook({}))).toBe(true);
    for (const color of EXTENSION_COLORS) expect(ok(withLook({ color }))).toBe(true);
  });

  it('refuses a bad icon name, a color outside the list and an unknown key', () => {
    expect(ok(withLook({ icon: 'Radar' }))).toBe(false);
    expect(ok(withLook({ icon: 'a/../b' }))).toBe(false);
    expect(ok(withLook({ color: 'orange' }))).toBe(false);
    expect(ok(withLook({ color: '#ff0000' }))).toBe(false);
    expect(ok(withLook({ tint: 'blue' }))).toBe(false);
  });

  it('puts the look in the record, only when declared', () => {
    const plain = recordOf(API_MANIFEST, BUILD, { api: IMAGE });
    expect(plain).not.toHaveProperty('icon');
    expect(plain).not.toHaveProperty('color');
    const pkg = PackageSchema.parse(withLook({ icon: 'radar', color: 'cyan' }));
    const record = validateRecord(recordOf(pkg, BUILD, { api: IMAGE }));
    expect(record).toMatchObject({ icon: 'radar', color: 'cyan' });
    expect(validateRecord({ ...plain })).toEqual(plain);
  });

  it('reaches the host entry of an extension with no app part', () => {
    const pkg = PackageSchema.parse(withLook({ icon: 'radar', color: 'cyan' }));
    const record = validateRecord(recordOf(pkg, BUILD, { api: IMAGE }));
    const doc = DiscoveryDocumentSchema.parse(
      discoveryDocument(record, 'https://probe.agentage.io', { serves: ['api'] })
    );
    const entry = entryOfDocument(doc);
    expect(entry).toMatchObject({ icon: 'radar', color: 'cyan' });
    const row = { ...entry, expose: {}, state: 'running' };
    expect(ExtensionEntrySchema.parse(row)).toMatchObject({ icon: 'radar', color: 'cyan' });
    expect(
      entryOfDocument(DiscoveryDocumentSchema.parse({ ...doc, icon: undefined, color: undefined }))
    ).not.toHaveProperty('icon');
  });

  it('gives the nav row the extension icon when app.icon is absent', async () => {
    const dir = await tempDir('agentage-look-');
    await mkdir(join(dir, 'dist/app'), { recursive: true });
    await writeFile(
      join(dir, 'dist/app/app.json'),
      json({ entry: 'app-0123456789.js', css: 'app-abcdef0123.css' })
    );
    const row = (look: object, app: object) =>
      appRowIn(
        dir,
        PackageSchema.parse({
          ...API_MANIFEST,
          agentage: { ...API_MANIFEST.agentage, parts: { api: true, app: true }, app, ...look },
        })
      );
    expect((await row({ icon: 'radar' }, { title: 'P' }))?.icon).toBe('radar');
    expect((await row({ icon: 'radar' }, { title: 'P', icon: 'star' }))?.icon).toBe('star');
    expect(await row({}, { title: 'P' })).not.toHaveProperty('icon');
  });
});
