import { PanelTab, Popup, Region, useAppShell } from '@agentage/app';
import { Button } from '@agentage/components/button';
import { DialogFooter } from '@agentage/components/dialog';
import { List } from '@agentage/components/entity-list';
import { NavRow, NavTree } from '@agentage/components/nav-tree';
import { History, Trash2 } from 'lucide-react';
import { useEffect } from 'react';

const NOTES = ['plan.md', 'team.md', 'ideas.md'];

// A small notes app: the shell draws the chrome from data; the app fills the slots.
// It only sets: the shell clears all of it when the app closes.
export const NotesApp = () => {
  const shell = useAppShell();
  const path = shell.route.path || NOTES[0]!;
  useEffect(() => {
    shell.setPages([{ title: 'Notes', path: '' }]);
    shell.setActions([
      {
        label: 'Delete',
        icon: <Trash2 aria-hidden="true" />,
        pinned: true,
        onSelect: () => shell.openPopup('delete'),
      },
      { label: 'History', onSelect: () => shell.openTab('history', { key: path }) },
      { label: 'Details', onSelect: () => shell.openTab('details') },
    ]);
  });
  const remove = () => {
    shell.closePopup();
    shell.notify({ text: `Deleted ${path}`, kind: 'ok' });
    shell.navigate('');
  };
  return (
    <>
      <Region name="lead">Notes / {path}</Region>
      <Region name="side">
        <List items={NOTES.map((n) => ({ id: n, title: n }))} onOpen={shell.navigate} />
      </Region>
      <Region name="nav">
        <NavTree aria-label="Recent notes">
          {NOTES.map((n) => (
            <NavRow key={n} selected={n === path} onClick={() => shell.navigate(n)}>
              {n}
            </NavRow>
          ))}
        </NavTree>
      </Region>
      <Region name="bottom" title="Activity" count={1}>
        Opened {path}
      </Region>
      <Popup id="delete" title="Delete note" size="sm">
        <p>Delete {path}? You cannot undo it.</p>
        <DialogFooter>
          <Button variant="ghost" onClick={() => shell.closePopup()}>
            Cancel
          </Button>
          <Button variant="destructive" onClick={remove}>
            Delete
          </Button>
        </DialogFooter>
      </Popup>
      <PanelTab type="details">{() => <p>Path: {path}</p>}</PanelTab>
      <PanelTab type="history" title="History" icon={<History aria-hidden="true" />}>
        {(tab) => <p>Versions of {tab.key || path}</p>}
      </PanelTab>
      <article>The text of {path}</article>
    </>
  );
};
