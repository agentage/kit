import { scopeOf } from '../auth/token-check.js';
import { type ExtensionPackage } from '../manifest/manifest.schema.js';
import { migratesStore } from '../manifest/parts.js';
import { prefixed, type ToolEntry } from '../mcp/tools.js';
import { storeMigrations } from '../store/migrations.js';
import { type RecordExtras } from './discovery.js';
import { shortText } from './short-text.js';

// Each tool as tools/list names it, with the scope tools/call needs.
export const toolRecords = (id: string, tools: Pick<ToolEntry, 'name' | 'spec'>[]) =>
  tools.map((tool) => ({ name: prefixed(id, tool.name), scope: scopeOf(id, tool.spec.scope) }));

// The tools as a host serves them: the build record has no description.
export const servedTools = (id: string, tools: Pick<ToolEntry, 'name' | 'spec'>[]) =>
  toolRecords(id, tools).map((record, i) => {
    const description = shortText(tools[i]?.spec.description ?? '');
    return description ? { ...record, description } : record;
  });

export const migrationsOf = async (dir: string, pkg: ExtensionPackage): Promise<RecordExtras> =>
  migratesStore(pkg) ? { migrations: (await storeMigrations(dir)).length } : {};
