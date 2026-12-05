import { readFileSync } from 'node:fs';

// Started like a SQLite process: it answers the data limit the kernel gave it, in bytes.
process.on('message', ({ id }: { id: number }) => {
  const limits = readFileSync('/proc/self/limits', 'utf8');
  const value = /^Max data size\s+(\S+)/m.exec(limits)?.[1] ?? null;
  process.send?.({ id, outcome: { ok: true, value } });
});
process.on('disconnect', () => process.exit(0));
