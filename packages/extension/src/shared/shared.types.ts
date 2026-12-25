import { type SettingValue } from '../context/context.js';
import { type Secrets } from '../context/secrets.js';
import {
  type Databases,
  type SecretMap,
  type SettingMap,
  type Settings,
} from '../context/shared-types.js';

export type DatabaseMode = 'own' | 'read' | 'write';

export type SqlValue = null | number | bigint | string | Uint8Array;

// Positional (?) or named (:name) parameters.
export type SqlParams = readonly SqlValue[] | Readonly<Record<string, SqlValue>>;

export interface SqlStep {
  sql: string;
  params?: SqlParams;
}

// A cloud git database: one smart HTTP repo of the caller; headers() reads the request in scope.
export interface GitRemote {
  readonly url: string;
  headers(): Record<string, string>;
  // A named repo of the same database (docs/data-service.md, Git): the smart HTTP URL of the repo `name`.
  readonly repo?: (name: string) => string;
  // The named repos of the caller that hold a ref, sorted.
  repos?: () => Promise<string[]>;
  // Removes one named repo with its folder. A repo that is not there is no error.
  drop?: (name: string) => Promise<void>;
}

// A local git database: the folder of the repos, and the env to run git with (no hook, no config of the host).
export interface GitFolder {
  readonly cwd: string;
  readonly env: Readonly<Record<string, string>>;
}

// The admin door of the data service: the same database, with a record for each call, for one other user.
export interface AdminDoor {
  user: string;
}

export interface Database {
  readonly mode: DatabaseMode;
  // Only on a cloud git database, whose SQL methods throw NOT_ALLOWED.
  readonly remote?: GitRemote;
  // Only on a local git database, whose SQL methods throw NOT_ALLOWED too.
  readonly git?: GitFolder;
  // Through the admin door of the cloud data service: the token has the admin scope of the extension, and
  // each call leaves a record with the reason. A host with no data service throws LOCAL_ADMIN.
  admin(reason: string, door: AdminDoor): Database;
  all<Row = Record<string, unknown>>(sql: string, params?: SqlParams): Promise<Row[]>;
  get<Row = Record<string, unknown>>(sql: string, params?: SqlParams): Promise<Row | undefined>;
  run(sql: string, params?: SqlParams): Promise<{ changes: number; lastInsertRowid: number }>;
  // All steps in one transaction: every one applies, or none does.
  batch(steps: SqlStep[]): Promise<void>;
}

// What a host gives a ctx: the database of a declared name (own, or <owner>.<name> when used).
export type DatabaseProvider = (name: string) => Database;

// With no generated src/agentage-env.d.ts the interfaces are empty: any key, the wide type.
export type Keyed<T, F> = keyof T extends never ? F : T;
export type KeyOf<T> = keyof T extends never ? string : Extract<keyof T, string>;
export type ValueOf<T, K, F> = keyof T extends never ? F : K extends keyof T ? T[K] : F;

export interface SharedOf<S, M, X, D> {
  // Own bare keys; a shared.<key> value is read with setting().
  readonly settings: Readonly<Keyed<S, Record<string, SettingValue>>>;
  readonly secrets: Secrets;
  // <owner>.<key>: own, shared.<key> declared in the manifest, or listed in uses.settings.
  setting<K extends KeyOf<M>>(key: K): ValueOf<M, K, SettingValue>;
  secret<K extends KeyOf<X>>(key: K): ValueOf<X, K, string>;
  db<N extends KeyOf<D>>(name: N): Database & { readonly mode: ValueOf<D, N, DatabaseMode> };
}

export type Shared = SharedOf<Settings, SettingMap, SecretMap, Databases>;
