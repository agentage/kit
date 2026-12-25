import { expect, it } from 'vitest';
import { type RunEvent } from './run-event.schema.js';
import { sourcesOf } from './sources.js';

const at = '2026-01-01T00:00:00.000Z';
const called = (call: string, args: unknown, ok?: boolean): RunEvent[] => [
  { type: 'tool.started', seq: 1, at, call, tool: 'probe_read', args },
  ...(ok === undefined ? [] : [{ type: 'tool.completed' as const, seq: 2, at, call, ok, ms: 1 }]),
];

it('marks a path that a tool call got, in a code span and in a link', () => {
  const events = [
    ...called('c1', { path: 'a.md' }, true),
    ...called('c2', { path: 'b c.md' }, true),
  ];
  expect(sourcesOf('See `a.md`, [b](b c.md) and `x/a.md`.', events)).toEqual([
    { path: 'a.md', read: true },
    { path: 'b c.md', read: true },
    { path: 'x/a.md', read: false },
  ]);
});

it('gives a path once, also after a stray backtick', () => {
  const events = called('c1', { path: 'a.md' }, true);
  expect(sourcesOf('It`s [`a.md`](a.md), `a.md`', events)).toEqual([{ path: 'a.md', read: true }]);
});

it('a call that failed or did not end read nothing; one that worked later did', () => {
  const failed = [...called('c1', { path: 'a.md' }, false), ...called('c2', { path: 'a.md' })];
  expect(sourcesOf('`a.md`', failed)).toEqual([{ path: 'a.md', read: false }]);
  const later = [...failed, ...called('c3', { path: 'a.md' }, true)];
  expect(sourcesOf('`a.md`', later)).toEqual([{ path: 'a.md', read: true }]);
});

it.each([[undefined], [null], ['a.md'], [{ paths: ['a.md'], text: 'see a.md' }]])(
  'the arguments %j name no note',
  (args) => {
    expect(sourcesOf('`a.md`', called('c1', args, true))).toEqual([{ path: 'a.md', read: false }]);
  }
);

it('takes no web address, no other file and no plain text', () => {
  expect(sourcesOf('`a.txt` b.md [c](https://example.com/c.md) `npm run`', [])).toEqual([]);
});

it('takes a link target with a fragment, angle brackets or a title', () => {
  const answer = '[a](a.md#heading) [b](<b c.md>) [d](d.md "The plan")';
  expect(sourcesOf(answer, []).map(({ path }) => path)).toEqual(['a.md', 'b c.md', 'd.md']);
});

it('takes a title in single quotes or parentheses, and a code span with spaces at its ends', () => {
  const answer = '[e](e.md \'plan\') [f](f.md (plan)) [g](<g h.md> "t") ` i.md `';
  const paths = ['e.md', 'f.md', 'g h.md', 'i.md'];
  expect(sourcesOf(answer, []).map(({ path }) => path)).toEqual(paths);
});
