import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { parseAgentFile } from './agent-file.js';
import { readFrontMatter } from './front-matter.js';

const ASK = `---
name: ask                      # the agent is memory/ask
title: Ask your memory
description: Answers questions, from the user's notes.
tools: [search, read, list]    # tools of the mcp part
                               # later: tools: { memory: [search, read] }
model: strong
limits: { turns: 6, seconds: 60, credits: 2.5 }
writes: none                   # later: { folders: [inbox/], max: 20, deletes: 0 }
cite: true
cloud: true
input: { question: string }
surface: { cli: true, panel: true, tool: false }
# triggers: [{ cron: "7 6 * * *" }]
---
Search first.
---
Give the path of each note.
`;

const MINIMAL = '---\nname: ask\ntitle: Ask\ndescription: Asks\ntools: [search]\n---\nSearch.\n';

const yaml = (block: string) => readFrontMatter(`---\n${block}\n---\nbody`).data;

describe('parseAgentFile', () => {
  it('reads every key, the body as the prompt and the hash of the whole file', () => {
    expect(parseAgentFile(ASK)).toEqual({
      name: 'ask',
      title: 'Ask your memory',
      description: "Answers questions, from the user's notes.",
      tools: ['search', 'read', 'list'],
      model: 'strong',
      limits: { turns: 6, seconds: 60, credits: 2.5 },
      writes: 'none',
      cite: true,
      cloud: true,
      input: { question: 'string' },
      surface: { cli: true, panel: true, tool: false },
      prompt: 'Search first.\n---\nGive the path of each note.',
      hash: `sha256:${createHash('sha256').update(ASK).digest('hex')}`,
    });
  });

  it('fills the defaults, and an edit of the prompt changes the hash', () => {
    const agent = parseAgentFile(MINIMAL);
    expect(agent).toMatchObject({
      model: 'balanced',
      limits: { turns: 12, seconds: 120, credits: 20 },
      cite: false,
      cloud: false,
      writes: 'none',
      surface: { cli: true, panel: false, tool: false },
    });
    expect(parseAgentFile(MINIMAL.replace('Search.', 'Search first.')).hash).not.toBe(agent.hash);
  });

  it.each([
    ['tools: [search]', 'tools: [search, search]', 'tools: names a tool twice'],
    ['tools: [search]', 'tools: https://x.test/mcp', 'tools: a list of tool names'],
    ['title: Ask', 'model: gpt', 'model: Invalid option'],
    ['title: Ask', 'triggers: none', 'Unrecognized key'],
    ['title: Ask', 'title: Ask\ncloud: maybe', 'cloud: Invalid input'],
    ['title: Ask', 'limits: { turns: 0 }', 'limits.turns: Too small'],
    ['title: Ask', 'writes: all', 'writes: none, or'],
    ['Search.', '', 'has no prompt'],
    ['---\nname', 'name', 'needs front matter'],
  ])('refuses %s as %s', (from, to, problem) => {
    expect(() => parseAgentFile(MINIMAL.replace(from, to))).toThrow(problem);
  });
});

describe('readFrontMatter', () => {
  it('reads quotes, comments, nested lists, a trailing comma and CRLF', () => {
    const block = `a: [x, 'it''s', "a, b"] # one\r\nb: { m: [s, r], c: [] }\r\nc: [x, ]\r\nd: "x: \\"y\\" # z"\r\ne: null`;
    expect(yaml(block)).toEqual({
      a: ['x', "it's", 'a, b'],
      b: { m: ['s', 'r'], c: [] },
      c: ['x'],
      d: 'x: "y" # z',
      e: null,
    });
  });

  it.each([
    ['a: x: y', 2],
    ['a: |\n  text', 2],
    ['a: [x', 2],
    ['a: [x y] z', 2],
    ['a: [x # y]', 2],
    ['a: [,]', 2],
    ['a: "x\\q"', 2],
    ['a: { b }', 2],
    ['a: x\n  more', 3],
    ['a:\n  - x', 2],
    ['a: &x 1', 2],
    ['no key', 2],
  ])('refuses %j at its line', (block, line) => {
    expect(() => yaml(block)).toThrow(`line ${line} is not supported`);
  });

  it('refuses a key that is there twice', () => {
    expect(() => yaml('a: 1\na: 2')).toThrow('has the key a twice');
    expect(() => yaml('a: { b: 1, b: 2 }')).toThrow('line 2 has the key b twice');
  });
});
