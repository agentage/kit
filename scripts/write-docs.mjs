import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { generatedPages, ROOT } from './docs-tables.mjs';

for (const { page, generated } of await generatedPages())
  writeFileSync(join(ROOT, page), generated);
