import { Popup, useAppShell } from '@agentage/app';
import { Button } from '@agentage/components/button';
import { DialogFooter } from '@agentage/components/dialog';
import { FormField } from '@agentage/components/form-field';
import { Input } from '@agentage/components/input';
import { useState } from 'react';

// The shell draws the frame; the app writes the body and opens it by its id.
export const RenamePopup = ({ name }: { name: string }) => {
  const shell = useAppShell();
  const [value, setValue] = useState(name);
  return (
    <>
      <button onClick={() => shell.openPopup('rename')}>Rename</button>
      <Popup id="rename" title="Rename note" size="sm">
        <FormField label="Name">
          <Input value={value} onChange={(e) => setValue(e.target.value)} />
        </FormField>
        <DialogFooter>
          <Button variant="ghost" onClick={() => shell.closePopup()}>
            Cancel
          </Button>
          <Button onClick={() => shell.closePopup()}>Save</Button>
        </DialogFooter>
      </Popup>
    </>
  );
};
