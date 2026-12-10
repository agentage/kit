import type { NavItem } from '@agentage/app';

export interface Note {
  updated: string;
  size: string;
  tags: string[];
  body: string;
}

const SHOWCASE = `# Markdown showcase

A note that uses each block the memory renderer knows.

## Headings

### Level three

Smaller headings nest in the outline at the right.

## Text

Plain text with **bold**, *italic*, \`inline code\` and a [link](https://agentage.io).

## Lists

- One memory for every AI
- Plain markdown files you own
- Synced between local and cloud hosts

### Task list

- [x] Write the note
- [ ] Link it from the plan

## Quotes and alerts

> Keep each pull request under 200 changed lines.

## Tables

| Extension | Version | State |
| --- | --- | --- |
| memory | 0.2.0 | running |
| factory | 0.1.4 | failed |

## Code blocks

\`\`\`bash
agentage extension up memory
\`\`\`

## Links

- Internal: [plan](work/tasks/plan.md)
- External: [agentage.io](https://agentage.io)
`;

const PLAN = `# Plan for the week

## Goals

- Ship the three-panel layout behind the demo flag
- Check the desktop drag regions

## Tasks

| Task | Owner | State |
| --- | --- | --- |
| Shell layout prototype | shell | in review |
| Desktop reserve block | desktop | done |
`;

const short = (title: string, text: string): string => `# ${title}\n\n## Summary\n\n${text}\n`;

export const NOTES: Record<string, Note> = {
  'markdown-showcase.md': {
    updated: '4m ago',
    size: '3.3 KB',
    tags: ['demo', 'markdown'],
    body: SHOWCASE,
  },
  'preferences.md': {
    updated: '1h ago',
    size: '0.4 KB',
    tags: ['me'],
    body: short('Preferences', 'Short answers. One dark theme.'),
  },
  'README.md': {
    updated: '2d ago',
    size: '0.6 KB',
    tags: [],
    body: short('README', 'This memory holds notes for the demo.'),
  },
  'work/tasks/plan.md': {
    updated: '10m ago',
    size: '0.5 KB',
    tags: ['work', 'weekly'],
    body: PLAN,
  },
  'work/tasks/review.md': {
    updated: '2h ago',
    size: '0.3 KB',
    tags: ['work'],
    body: short('Review', 'Tab order, zoom, the reserve block.'),
  },
  'people/alex.md': {
    updated: '3d ago',
    size: '0.2 KB',
    tags: ['people'],
    body: short('Alex', 'Owns the cloud host.'),
  },
  'people/team.md': {
    updated: '4d ago',
    size: '0.3 KB',
    tags: ['people'],
    body: short('Team', 'Who owns which extension.'),
  },
  'journal/2026-12-09.md': {
    updated: '1d ago',
    size: '0.2 KB',
    tags: ['journal'],
    body: short('2026-12-09', 'Shipped the usage page.'),
  },
  'journal/2026-12-10.md': {
    updated: '5h ago',
    size: '0.2 KB',
    tags: ['journal'],
    body: short('2026-12-10', 'Started the shell layout.'),
  },
  'projects/shell.md': {
    updated: '6h ago',
    size: '0.4 KB',
    tags: ['project'],
    body: short('Shell', 'The dashboard shell layout.'),
  },
};

export const FOLDERS = ['journal', 'people', 'projects', 'work', 'work/tasks'];

export const childrenOf = (folder: string): { folders: string[]; files: string[] } => {
  const pre = folder ? `${folder}/` : '';
  const direct = (p: string) => p.startsWith(pre) && !p.slice(pre.length).includes('/');
  return {
    folders: FOLDERS.filter(direct),
    files: Object.keys(NOTES).filter(direct),
  };
};

export const countIn = (folder: string): number =>
  Object.keys(NOTES).filter((p) => p.startsWith(`${folder}/`)).length;

// The headings of a note, for the Contents outline.
export const outlineOf = (body: string): { level: number; text: string }[] =>
  body
    .split('\n')
    .map((l) => /^(#{2,3}) (.+)$/.exec(l))
    .filter((m): m is RegExpExecArray => !!m)
    .map((m) => ({ level: m[1]!.length, text: m[2]! }));

// Recent notes for the shell nav section, with a relative time at the right.
export const RECENT: NavItem[] = Object.entries(NOTES)
  .slice(0, 10)
  .map(([path, n]) => ({
    title: path.split('/').at(-1)!,
    path,
    icon: 'file-text',
    meta: n.updated.replace(' ago', ''),
  }));
