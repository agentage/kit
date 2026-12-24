#!/usr/bin/env node
// Markdown lint in one file with no dependency: dead relative links, long lines, plan ids.
import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

export const CONFIG = 'docs-lint.json';
export const DEFAULTS = { longLinesIn: ['docs/', 'README.md'], maxLine: 400, skip: [], allow: [] };

const PLAN_IDS = [
  /\bD\d{1,3}\b/g, // a decision code: D5, D125
  /\b[A-Z]\.?\d{1,2}(?:\.\d{1,2})+\b/g, // a stage code: S1.2, J.4.3
  /(?<=\()[A-Z]\d{1,2}(?=\))/g, // a short code in brackets: (C2)
  /\bspec (?:section )?\d+(?:\.\d+)*/gi,
  /\bnorth star\b/gi,
];
const FENCE = /^\s*(?:>\s*)*(?:[-*+]\s+|\d+[.)]\s+)?(`{3,}|~{3,})(.*)$/;
const LINK = /\]\(\s*<?([^)\s>]+)>?(?:\s+["'][^)]*)?\s*\)/g;
const DEFINITION = /^ {0,3}\[[^\]]+\]:\s*<?([^\s>]+)>?/g;
const HTML_LINK = /<(?:a|img|source)\b[^>]*?\s(?:href|src|srcset)="([^"\s]+)"/g;

const under = (file, paths) =>
  paths.some((p) => (p.endsWith('/') ? file.startsWith(p) : file === p));

// The lines outside a code fence, as { text, line }.
export const proseLines = (source) => {
  let open;
  return source.split(/\r?\n/).flatMap((text, i) => {
    const [, mark, rest] = FENCE.exec(text) ?? [];
    if (open) {
      if (mark?.startsWith(open) && !rest.trim()) open = undefined;
      return [];
    }
    if (mark && !(mark[0] === '`' && rest.includes('`'))) {
      open = mark;
      return [];
    }
    return [{ text, line: i + 1 }];
  });
};

const withoutCode = (text) => text.replace(/(`+)(?!`).*?(?<!`)\1(?!`)/g, '');

// The anchor GitHub gives a heading.
export const slug = (heading) =>
  heading
    .replace(/\s+#+\s*$/, '')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}_\- ]/gu, '')
    .replace(/ /g, '-');

export const anchorsOf = (source) => {
  const [anchors, seen] = [new Set(), new Map()];
  for (const { text } of proseLines(source)) {
    for (const [, id] of withoutCode(text).matchAll(/<[a-z]+\b[^>]*?\s(?:id|name)="([^"]+)"/gi))
      anchors.add(id);
    const [, heading] = /^ {0,3}#{1,6}\s+(.+)$/.exec(text) ?? [];
    if (!heading) continue;
    const base = slug(heading);
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    anchors.add(count ? `${base}-${count}` : base);
  }
  return anchors;
};

const linkFault = (root, file, target) => {
  if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(target)) return undefined;
  const [path, anchor] = target.split('#').map(decodeURIComponent);
  const from = path.startsWith('/') ? '.' : dirname(file);
  const to = path ? normalize(join(from, path.split('?')[0])) : file;
  if (to.startsWith('..') || !existsSync(join(root, to))) return `no file ${to}`;
  if (!anchor || !to.endsWith('.md') || statSync(join(root, to)).isDirectory()) return undefined;
  return anchorsOf(readFileSync(join(root, to), 'utf8')).has(anchor)
    ? undefined
    : `no heading #${anchor} in ${to}`;
};

const linkFindings = (root, file, text) =>
  [LINK, DEFINITION, HTML_LINK]
    .flatMap((pattern) => [...withoutCode(text).matchAll(pattern)])
    .map(([, target]) => ({ rule: 'link', text: target, why: linkFault(root, file, target) }))
    .filter(({ why }) => why);

const planFindings = (text) =>
  PLAN_IDS.flatMap((pattern) => withoutCode(text).match(pattern) ?? []).map((id) => ({
    rule: 'plan-id',
    text: id,
    why: 'a reader has no plan: say it in words',
  }));

const longFindings = (text, max) =>
  text.length <= max || text.trimStart().startsWith('|')
    ? []
    : [{ rule: 'long-line', text, why: `${text.length} characters, at most ${max}` }];

export const lintFile = (root, file, config = DEFAULTS) =>
  proseLines(readFileSync(join(root, file), 'utf8')).flatMap(({ text, line }) =>
    [
      ...linkFindings(root, file, text),
      ...(under(file, config.longLinesIn) ? longFindings(text, config.maxLine) : []),
      ...planFindings(text),
    ].map((finding) => ({ file, line, ...finding }))
  );

const allows = (entry, found) =>
  entry.file === found.file && entry.rule === found.rule && found.text.includes(entry.text);

// The findings no entry allows, plus each entry that has no reason or that nothing needs.
export const applyAllow = (findings, allow) => [
  ...findings.filter((found) => !allow.some((entry) => entry.text && allows(entry, found))),
  ...allow
    .filter(
      (entry) => !entry.reason?.trim() || !entry.text || !findings.some((f) => allows(entry, f))
    )
    .map((entry) => ({
      file: CONFIG,
      line: 1,
      rule: 'allow',
      text: `${entry.file} ${entry.rule} ${entry.text}`,
      why:
        entry.reason?.trim() && entry.text ? 'nothing needs this entry' : 'needs text and reason',
    })),
];

export const lintRepo = (root) => {
  const path = join(root, CONFIG);
  const config = { ...DEFAULTS, ...(existsSync(path) && JSON.parse(readFileSync(path, 'utf8'))) };
  const args = ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '*.md'];
  const files = execFileSync('git', args, { cwd: root, encoding: 'utf8' }).split('\0');
  // A symlink (AGENTS.md) is a second name of a page that is read anyway.
  const isPage = (f) => lstatSync(join(root, f), { throwIfNoEntry: false })?.isFile();
  const pages = files.filter((f) => f && isPage(f) && !under(f, config.skip));
  const findings = pages.flatMap((file) => lintFile(root, file, config));
  return { pages, findings: applyAllow(findings, config.allow) };
};

const main = () => {
  const { pages, findings } = lintRepo(process.cwd());
  for (const { file, line, rule, text, why } of findings)
    console.error(`${file}:${line} ${rule}: ${text.slice(0, 80)} (${why})`);
  console.log(`docs-lint: ${pages.length} pages, ${findings.length} findings`);
  if (findings.length) process.exitCode = 1;
};

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
