import { type ExtensionPackage } from './manifest.schema.js';

// The manifest fields only a local host serves; LOCAL_ONLY shrinks as the estate learns them.
export const LOCAL_ONLY = ['databases', 'uses'] as const;

export type LocalOnlyField = (typeof LOCAL_ONLY)[number];

export class LocalOnlyError extends Error {
  override readonly name = 'LocalOnlyError';

  constructor(
    readonly id: string,
    readonly fields: LocalOnlyField[]
  ) {
    super(`${id} declares ${fields.join(' and ')}: a local host runs it, the estate does not yet`);
  }
}

const declares = ({ agentage }: ExtensionPackage, field: LocalOnlyField): boolean =>
  field === 'databases'
    ? Object.keys(agentage.databases ?? {}).length > 0
    : Object.values(agentage.uses ?? {}).some((entries) => entries.length > 0);

// The estate refusal: undefined when the estate can serve the manifest.
export const localOnlyRefusal = (pkg: ExtensionPackage): LocalOnlyError | undefined => {
  const fields = LOCAL_ONLY.filter((field) => declares(pkg, field));
  return fields.length ? new LocalOnlyError(pkg.agentage.id, fields) : undefined;
};
