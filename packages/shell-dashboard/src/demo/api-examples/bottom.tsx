import { Region } from '@agentage/app';

// The bottom panel: the shell draws the bar from title and count; it shows while this is mounted.
export const Activity = ({ lines }: { lines: string[] }) => (
  <Region name="bottom" title="Activity" count={lines.length}>
    {lines.map((l) => (
      <p key={l}>{l}</p>
    ))}
  </Region>
);
