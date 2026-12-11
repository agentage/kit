import { Region } from '@agentage/app';

// Rows of the bottom panel; it shows only with a bottom bar (setBottomBar).
export const Bottom = ({ lines }: { lines: string[] }) => (
  <Region name="bottom">
    {lines.map((line) => (
      <p key={line}>{line}</p>
    ))}
  </Region>
);
