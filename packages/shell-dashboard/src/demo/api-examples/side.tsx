import { Region, useAppShell } from '@agentage/app';
import { List } from '@agentage/components/entity-list';

// A list left of the page; the shell gives the pane and its splitter.
export const Side = ({ paths }: { paths: string[] }) => {
  const shell = useAppShell();
  return (
    <Region name="side">
      <List
        aria-label="Notes"
        items={paths.map((p) => ({ id: p, title: p }))}
        onOpen={(p) => shell.navigate(p)}
      />
    </Region>
  );
};
