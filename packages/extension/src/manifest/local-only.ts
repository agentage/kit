import { DATA_ENV } from '../host/data-env.js';
import { type Env } from '../runtime/build-info.js';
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
    super(
      `${id} declares ${fields.join(' and ')}: a local host runs it, the estate does not yet` +
        (fields.includes('databases') ? `; databases also run where ${DATA_ENV.url} is set` : '')
    );
  }
}

const declares = ({ agentage }: ExtensionPackage, field: LocalOnlyField): boolean =>
  field === 'databases'
    ? Object.keys(agentage.databases ?? {}).length > 0
    : Object.values(agentage.uses ?? {}).some((entries) => entries.length > 0);

// A host with a data service has AGENTAGE_DATA_URL in its env (spec: data service, host render).
export const hasDataService = (env: Env): boolean => Boolean(env[DATA_ENV.url]);

// The estate refusal: undefined when the host can serve the manifest; `env` is the host's.
export const localOnlyRefusal = (
  pkg: ExtensionPackage,
  env: Env = {}
): LocalOnlyError | undefined => {
  const served = (field: LocalOnlyField) => field === 'databases' && hasDataService(env);
  const fields = LOCAL_ONLY.filter((field) => !served(field) && declares(pkg, field));
  return fields.length ? new LocalOnlyError(pkg.agentage.id, fields) : undefined;
};
