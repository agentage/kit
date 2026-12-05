import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { checkDataVersion, engineMajor } from './pglite-version.js';
import { type InTransaction, type TransactionalStore } from './owned-store.js';
import { type QueryResult, type Row, type Store } from './store.types.js';

interface PGliteQuery {
  query<R>(text: string, params?: unknown[]): Promise<{ rows: R[] }>;
}

interface PGliteLike extends PGliteQuery {
  transaction<T>(fn: (tx: PGliteQuery) => Promise<T>): Promise<T>;
  exec(text: string): Promise<{ rows: Row[] }[]>;
  close(): Promise<void>;
}

export interface PgliteStore extends TransactionalStore {
  close(): Promise<void>;
}

// Where a store keeps its files (none: in memory) and a package folder that may hold PGlite.
export interface StoreAt {
  dataDir?: string;
  from?: string;
}

type PGliteModule = { PGlite: new (dataDir?: string) => PGliteLike };

const PGLITE = '@electric-sql/pglite';

export const pgliteMissing = (tried: string[]): string =>
  `${PGLITE} is not installed (looked in ${tried.join(', then ')}): the host brings it, npm install ${PGLITE}`;

const notFound = (err: unknown): boolean =>
  ['ERR_MODULE_NOT_FOUND', 'MODULE_NOT_FOUND'].includes(String((err as { code?: unknown }).code));

const fromPackage = async (from: string): Promise<PGliteModule> => {
  const file = createRequire(join(from, 'package.json')).resolve(PGLITE);
  return (await import(pathToFileURL(file).href)) as PGliteModule;
};

// The host's own copy first (the kit's resolution), then the hosted package's; only a missing one is reworded.
export const loadPglite = async (
  from?: string,
  kitCopy: () => Promise<unknown> = () => import(PGLITE)
): Promise<PGliteModule> => {
  try {
    return (await kitCopy()) as PGliteModule;
  } catch (err) {
    if (!notFound(err)) throw err;
    if (!from) throw new Error(pgliteMissing(['the kit']), { cause: err });
    return fromPackage(from).catch((again: unknown) => {
      if (!notFound(again)) throw again;
      throw new Error(pgliteMissing(['the kit', from]), { cause: again });
    });
  }
};

// Like pg: a parameterless query may hold several statements (migrations), the last one answers.
const bound = (db: PGliteLike): Store => ({
  query: async <R extends Row>(text: string, params?: unknown[]): Promise<QueryResult<R>> => {
    if (params && params.length > 0) return db.query<R>(text, params);
    const results = await db.exec(text);
    return { rows: (results.at(-1)?.rows ?? []) as R[] };
  },
});

const opened = async (prepare: (store: Store) => Promise<unknown>, at: StoreAt) => {
  const { PGlite } = await loadPglite(at.from);
  if (at.dataDir) checkDataVersion(at.dataDir, engineMajor(at.from));
  const db = new PGlite(at.dataDir);
  const store = bound(db);
  await prepare(store).catch(async (err: unknown) => {
    await db.close();
    throw err;
  });
  return { ...store, db };
};

// In-process Postgres (WASM), prepared once on first use; a failed prepare leaves no open database.
export const createPgliteStore = (
  prepare: (store: Store) => Promise<unknown>,
  at: StoreAt = {}
): PgliteStore => {
  let ready: Promise<Store & { db: PGliteLike }> | undefined;
  const start = () => opened(prepare, at);
  // PGlite's query always prepares: one statement; its transaction holds the one connection.
  const transaction: InTransaction = async (fn) =>
    (await (ready ??= start())).db.transaction((tx) =>
      fn((text, params) => tx.query(text, params))
    );
  return {
    query: async (text, params) => (await (ready ??= start())).query(text, params),
    transaction,
    close: async () => {
      if (ready) await (await ready).db.close();
    },
  };
};
