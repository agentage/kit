// A key outside the manifest is <owner>.<key>: the owner is an extension id or `shared`.
export const SHARED_OWNER = 'shared';

export type QualifiedKey = `${string}.${string}`;

export interface ParsedKey {
  owner: string;
  key: string;
}

export interface DatabaseUse {
  owner: string;
  name: string;
  write: boolean;
}

export const isSharedKey = (key: string): boolean => key.startsWith(`${SHARED_OWNER}.`);

// An extension id has no dot, so the first dot ends the owner.
export const parseQualifiedKey = (qualified: string): ParsedKey => {
  const dot = qualified.indexOf('.');
  if (dot <= 0 || dot === qualified.length - 1) {
    throw new Error(`${qualified} is not a qualified key: <owner>.<key>`);
  }
  return { owner: qualified.slice(0, dot), key: qualified.slice(dot + 1) };
};

// A manifest key that is shared.<name> is already qualified.
export const qualify = (owner: string, key: string): QualifiedKey =>
  isSharedKey(key) ? (key as QualifiedKey) : `${owner}.${key}`;

export const parseDatabaseUse = (entry: string): DatabaseUse => {
  const write = entry.endsWith(':write');
  const { owner, key } = parseQualifiedKey(write ? entry.slice(0, -':write'.length) : entry);
  return { owner, name: key, write };
};
