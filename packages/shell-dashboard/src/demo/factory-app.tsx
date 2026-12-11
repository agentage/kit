import { useAppShell } from '@agentage/app';
import { Chip } from '@agentage/components/chip';
import { useEffect } from 'react';

const COLS: [string, [string, string][]][] = [
  [
    'To do',
    [
      ['Port usage page', 'account'],
      ['Tab order in side panel', 'shell'],
    ],
  ],
  [
    'In progress',
    [
      ['Shell layout prototype', 'shell'],
      ['Desktop reserve block', 'desktop'],
    ],
  ],
  ['Failed', [['nightly-build', 'factory']]],
  [
    'Done',
    [
      ['memory 0.2.0 release', 'memory'],
      ['Usage table', 'account'],
      ['Inbox extension', 'inbox'],
    ],
  ],
];

// A small board: each card is a task of the code factory.
export const FactoryApp = () => {
  const shell = useAppShell();
  useEffect(() =>
    shell.setPages([
      { title: 'Board', path: '' },
      { title: 'Runs', path: 'runs' },
      { title: 'Failed', path: 'failed' },
    ])
  );
  return (
    <div className="demo-page">
      <div className="board">
        {COLS.map(([title, cards]) => (
          <section key={title} className="bcol" aria-label={title}>
            <h3>
              {title} <span className="muted">{cards.length}</span>
            </h3>
            {cards.map(([t, scope]) => (
              <div key={t} className="bcard">
                <b>{t}</b>
                <Chip size="sm" variant={title === 'Failed' ? 'destructive' : 'secondary'}>
                  {scope}
                </Chip>
              </div>
            ))}
          </section>
        ))}
      </div>
    </div>
  );
};
