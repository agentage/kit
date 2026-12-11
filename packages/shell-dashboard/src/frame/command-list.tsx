import { Command, CommandGroup, CommandItem } from '@agentage/components/command';
import type { Command as Cmd } from './frame.types.js';

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  commands: Cmd[];
}

const SHELL = 'Shell';

const groupsOf = (commands: Cmd[]): [string, Cmd[]][] => {
  const map = new Map<string, Cmd[]>();
  for (const c of commands) map.set(c.group ?? SHELL, [...(map.get(c.group ?? SHELL) ?? []), c]);
  return [...map];
};

// Ctrl+K: one line per app row plus the frame commands (K13), under group headings.
export const CommandList = ({ open, onOpenChange, commands }: Props) => (
  <Command
    open={open}
    onOpenChange={onOpenChange}
    placeholder="Type a command"
    dialogLabel="Command list"
    aria-label="Command"
    className="cmdk"
  >
    {groupsOf(commands).map(([heading, list]) => (
      <CommandGroup key={heading} heading={heading}>
        {list.map((c) => (
          <CommandItem
            key={c.id}
            icon={c.icon}
            onClick={() => {
              onOpenChange(false);
              c.run();
            }}
          >
            {c.label}
          </CommandItem>
        ))}
      </CommandGroup>
    ))}
  </Command>
);
