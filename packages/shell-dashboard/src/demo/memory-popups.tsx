import { Popup, useAppShell } from '@agentage/app';
import { Button } from '@agentage/components/button';
import {
  DescriptionDetail,
  DescriptionList,
  DescriptionTerm,
} from '@agentage/components/description-list';
import { DialogFooter } from '@agentage/components/dialog';
import { FormField } from '@agentage/components/form-field';
import { Input } from '@agentage/components/input';
import { useState, type FormEvent } from 'react';
import type { Note } from './memory-notes.js';

const nameOf = (path: string) => path.split('/').pop() ?? path;

// One text field with Save and Cancel; the demo only sends a notice.
const RenameForm = ({ path }: { path: string }) => {
  const shell = useAppShell();
  const [name, setName] = useState(nameOf(path));
  const save = (e: FormEvent) => {
    e.preventDefault();
    shell.notify({ text: `Renamed to ${name} (demo)`, kind: 'ok' });
    shell.closePopup();
  };
  return (
    <form className="flex h-full flex-col" onSubmit={save}>
      <FormField label="Name" className="flex-1">
        <Input value={name} onChange={(e) => setName(e.target.value)} mono />
      </FormField>
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={() => shell.closePopup()}>
          Cancel
        </Button>
        <Button type="submit">Save</Button>
      </DialogFooter>
    </form>
  );
};

// The two popups of the note: Rename (a form) and Note info (read only).
export const MemoryPopups = ({ path, note }: { path: string; note: Note | undefined }) => (
  <>
    <Popup id="rename" title="Rename note" size="sm">
      <RenameForm key={path} path={path} />
    </Popup>
    <Popup id="info" title="Note info" size="sm">
      <DescriptionList>
        <DescriptionTerm>Path</DescriptionTerm>
        <DescriptionDetail mono>{path}</DescriptionDetail>
        <DescriptionTerm>Updated</DescriptionTerm>
        <DescriptionDetail>{note?.updated ?? 'none'}</DescriptionDetail>
        <DescriptionTerm>Size</DescriptionTerm>
        <DescriptionDetail>{note?.size ?? 'none'}</DescriptionDetail>
        <DescriptionTerm>Tags</DescriptionTerm>
        <DescriptionDetail>{note?.tags.join(', ') || 'none'}</DescriptionDetail>
      </DescriptionList>
    </Popup>
  </>
);
