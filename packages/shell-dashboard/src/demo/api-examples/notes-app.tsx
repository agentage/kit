import { PanelTab, Popup, Region, useAppShell } from '@agentage/app';
import { Button } from '@agentage/components/button';
import { DialogFooter } from '@agentage/components/dialog';
import { List } from '@agentage/components/entity-list';
import { History } from 'lucide-react';
import { useEffect } from 'react';

const NOTES = ['plan.md', 'team.md', 'ideas.md'];

// A small notes app: a list at the side, the note as the page, a popup and a tab type.
export const NotesApp = () => {
  const shell = useAppShell();
  const path = shell.route.path || NOTES[0]!;
  useEffect(() => {
    shell.setPages([{ title: 'Notes', path: '' }]);
    shell.setNavSection({ title: 'Recent', items: NOTES.map((n) => ({ title: n, path: n })) });
    shell.setBottomBar({ title: 'Activity', count: 1 });
    return () => (shell.setNavSection(null), shell.setBottomBar(null));
  }, [shell]);
  useEffect(() => {
    shell.setMenu([
      { label: 'Delete note', onSelect: () => shell.openPopup('delete') },
      { label: 'History', onSelect: () => shell.openTab('history', { key: path }) },
      { label: 'Details', onSelect: () => shell.openAside('details') },
    ]);
    return () => shell.setMenu(null);
  }, [shell, path]);
  const remove = () => {
    shell.closePopup();
    shell.notify({ text: `Deleted ${path}`, kind: 'ok' });
    shell.navigate('');
  };
  return (
    <>
      <Region name="lead">{path}</Region>
      <Region name="actions">
        <Button size="sm" onClick={() => shell.openPopup('delete')}>
          Delete
        </Button>
      </Region>
      <Region name="side">
        <List items={NOTES.map((n) => ({ id: n, title: n }))} onOpen={shell.navigate} />
      </Region>
      <Region name="aside">Path: {path}</Region>
      <Region name="bottom">Opened {path}</Region>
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
      <PanelTab type="history" title="History" icon={<History aria-hidden="true" />}>
        {(tab) => <p>Versions of {tab.key || path}</p>}
      </PanelTab>
      <article>The text of {path}</article>
    </>
  );
};
