import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { anchorsOf, applyAllow, lintRepo, proseLines, slug } from './docs-lint.mjs';

let root;
const write = (files) => {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
};
// The findings of a repo with these files, as "file:line rule".
const lint = (files) => {
  write(files);
  return lintRepo(root).findings.map(({ file, line, rule }) => `${file}:${line} ${rule}`);
};

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'docs-lint-'));
  execFileSync('git', ['init', '-q'], { cwd: root });
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('links', () => {
  it('passes a link to a file, a folder, a heading and another site', () => {
    const page =
      '# Top\n[a](b.md#one-two) [b](#top) [c](../src) [d](/docs/b.md) [e](https://x.io/y)';
    expect(lint({ 'docs/a.md': page, 'docs/b.md': '## One `two`', 'src/x.ts': '' })).toEqual([]);
  });

  it.each([
    ['a missing file', '[a](no.md)'],
    ['a missing heading of this page', '[a](#no)'],
    ['a missing heading of another page', '[a](b.md#no)'],
    ['a missing image', '![a](no.png)'],
    ['a link in a table', '| [a](no.md) |'],
    ['a link definition', '[a]: no.md'],
    ['an HTML image', '<img alt="x" src="no.svg" />'],
    ['a path out of the repo', '[a](../../no.md)'],
  ])('fails on %s', (_name, page) => {
    expect(lint({ 'docs/a.md': page, 'docs/b.md': '# B' })).toEqual(['docs/a.md:1 link']);
  });

  it('reads no link in code', () => {
    expect(lint({ 'a.md': '`[a](no.md)`\n\n```md\n[a](no.md)\n```\n' })).toEqual([]);
  });
});

describe('headings', () => {
  it('gives the anchor of GitHub', () => {
    expect(slug('`ctx.db()` & the [data](x.md) service_1')).toBe('ctxdb--the-data-service_1');
  });

  it('numbers a repeated heading, reads an HTML id and skips a fence', () => {
    const page = '# A\n## A\n<a id="own"></a>\n~~~\n# Code\n~~~\n';
    expect([...anchorsOf(page)]).toEqual(['a', 'a-1', 'own']);
  });

  it('ends a fence only at a mark that is as long', () => {
    expect(proseLines('````\n```\nin\n````\nout')).toEqual([{ text: 'out', line: 5 }]);
  });
});

describe('long lines', () => {
  const long = 'x'.repeat(401);

  it('fails over 400 characters in docs and the root README only', () => {
    const files = { 'docs/a/b.md': long, 'README.md': `ok\n${long}`, 'pkg/README.md': long };
    expect(lint(files)).toEqual(['README.md:2 long-line', 'docs/a/b.md:1 long-line']);
  });

  it('passes 400 characters, a table and code', () => {
    const page = `${'x'.repeat(400)}\n\n| ${long} |\n\n\`\`\`\n${long}\n\`\`\`\n`;
    expect(lint({ 'docs/a.md': page })).toEqual([]);
  });
});

describe('plan ids', () => {
  it.each([
    'see D5',
    '(D125)',
    'stage S1.2',
    '(J.4.3)',
    '(C2)',
    'Spec 3.2',
    'spec section 7',
    'the north star',
  ])('fails on %s', (text) => expect(lint({ 'a.md': text })).toEqual(['a.md:1 plan-id']));

  it.each(['RS256 and E2E', 'an S3 bucket', 'Node 24.23', 'v1.2.3', '`D5`', 'the spec has 7 keys'])(
    'passes %s',
    (text) => expect(lint({ 'a.md': text })).toEqual([])
  );
});

describe('the allow list', () => {
  const found = { file: 'a.md', line: 1, rule: 'plan-id', text: 'D5', why: '' };
  const entry = { file: 'a.md', rule: 'plan-id', text: 'D5', reason: 'a paper size' };

  it('drops a finding that an entry names', () => {
    expect(applyAllow([found], [entry])).toEqual([]);
  });

  it.each([
    ['no reason', [found], { ...entry, reason: ' ' }],
    ['no finding', [], entry],
  ])('fails on an entry with %s', (_name, findings, bad) => {
    expect(applyAllow(findings, [bad]).map(({ rule }) => rule)).toEqual(['allow']);
  });

  it('reads the config file, with skipped paths', () => {
    const config = JSON.stringify({ skip: ['old/'], allow: [entry] });
    expect(lint({ 'a.md': 'D5', 'old/b.md': 'D5', 'docs-lint.json': config })).toEqual([]);
  });
});

it('reads a page with a symlink once', () => {
  symlinkSync('a.md', join(root, 'AGENTS.md'));
  expect(lint({ 'a.md': 'D5' })).toEqual(['a.md:1 plan-id']);
});

it('exits 1 and names the place as a program', () => {
  write({ 'a.md': 'ok\n[a](no.md)' });
  const script = join(import.meta.dirname, 'docs-lint.mjs');
  const { status, stderr } = spawnSync(process.execPath, [script], { cwd: root, encoding: 'utf8' });
  expect([status, stderr.trim()]).toEqual([1, 'a.md:2 link: no.md (no file no.md)']);
});
