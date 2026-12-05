import { describe, expect, it } from 'vitest';
import {
  ACTION,
  authorize,
  authorizeMigration,
  MIGRATION_MODULES,
  SQLITE_DENY,
  SQLITE_OK,
} from './authorizer.js';

const CREATE_TABLE = 2;
const DROP_TABLE = 11;
const ALTER_TABLE = 26;
const CREATE_TEMP_TABLE = 4;

describe('authorize', () => {
  it('refuses ATTACH (and so VACUUM INTO), DETACH and load_extension in every mode', () => {
    for (const mode of ['own', 'read', 'write'] as const) {
      expect(authorize(mode, ACTION.ATTACH, '/tmp/x.db', null)).toBe(SQLITE_DENY);
      expect(authorize(mode, ACTION.DETACH, 'x', null)).toBe(SQLITE_DENY);
      expect(authorize(mode, ACTION.FUNCTION, null, 'load_extension')).toBe(SQLITE_DENY);
    }
  });

  it('lets an own handle change its schema and set pragmas', () => {
    for (const action of [CREATE_TABLE, DROP_TABLE, ALTER_TABLE, ACTION.PRAGMA])
      expect(authorize('own', action, 't', null)).toBe(SQLITE_OK);
  });

  it('lets a write handle change data only', () => {
    for (const action of [ACTION.INSERT, ACTION.UPDATE, ACTION.DELETE, ACTION.SELECT, ACTION.READ])
      expect(authorize('write', action, 't', null)).toBe(SQLITE_OK);
    expect(authorize('write', ACTION.FUNCTION, null, 'lower')).toBe(SQLITE_OK);
    for (const action of [CREATE_TABLE, DROP_TABLE, ALTER_TABLE, CREATE_TEMP_TABLE, ACTION.PRAGMA])
      expect(authorize('write', action, 't', null)).toBe(SQLITE_DENY);
  });

  it('lets a read handle read only: no pragma, no temp table', () => {
    for (const action of [ACTION.SELECT, ACTION.READ, ACTION.TRANSACTION, ACTION.RECURSIVE])
      expect(authorize('read', action, 't', null)).toBe(SQLITE_OK);
    for (const action of [ACTION.PRAGMA, CREATE_TEMP_TABLE, ACTION.SAVEPOINT])
      expect(authorize('read', action, 't', null)).toBe(SQLITE_DENY);
  });

  it('lets read and write handles read data_version (fts5 does), never set it', () => {
    for (const mode of ['read', 'write'] as const) {
      expect(authorize(mode, ACTION.PRAGMA, 'data_version', null)).toBe(SQLITE_OK);
      expect(authorize(mode, ACTION.PRAGMA, 'DATA_VERSION', '3')).toBe(SQLITE_DENY);
      expect(authorize(mode, ACTION.PRAGMA, 'schema_version', null)).toBe(SQLITE_DENY);
    }
  });
});

describe('authorizeMigration', () => {
  it('lets a migration change the schema and data, and use foreign keys', () => {
    for (const action of [CREATE_TABLE, DROP_TABLE, ALTER_TABLE, ACTION.INSERT, ACTION.SAVEPOINT])
      expect(authorizeMigration(action, 't', null)).toBe(SQLITE_OK);
    expect(authorizeMigration(ACTION.PRAGMA, 'foreign_keys', 'ON')).toBe(SQLITE_OK);
  });

  it('refuses ATTACH, DETACH, load_extension, transaction control and the other pragmas', () => {
    const refused: [number, string | null, string | null][] = [
      [ACTION.ATTACH, '/tmp/x.db', null],
      [ACTION.DETACH, 'x', null],
      [ACTION.FUNCTION, null, 'LOAD_EXTENSION'],
      [ACTION.FUNCTION, null, 'fts3_tokenizer'],
      [ACTION.TRANSACTION, 'COMMIT', null],
      [ACTION.PRAGMA, 'user_version', '9'],
      [ACTION.PRAGMA, 'max_page_count', '99999999'],
      [ACTION.PRAGMA, 'writable_schema', 'ON'],
      [ACTION.PRAGMA, null, null],
    ];
    for (const [action, a1, a2] of refused)
      expect(authorizeMigration(action, a1, a2)).toBe(SQLITE_DENY);
  });
});

describe('virtual tables and page tables', () => {
  it('lets a migration create the listed modules only', () => {
    expect([...MIGRATION_MODULES].sort()).toEqual(['fts3', 'fts4', 'fts5', 'fts5vocab', 'rtree']);
    for (const module of MIGRATION_MODULES)
      expect(authorizeMigration(ACTION.CREATE_VTABLE, 'f', module)).toBe(SQLITE_OK);
    for (const module of ['dbstat', 'csv', 'zipfile', null])
      expect(authorizeMigration(ACTION.CREATE_VTABLE, 'f', module)).toBe(SQLITE_DENY);
  });

  it('refuses a read of dbstat and sqlite_dbpage for every profile', () => {
    for (const table of ['dbstat', 'DBSTAT', 'sqlite_dbpage']) {
      expect(authorizeMigration(ACTION.READ, table, 'pgno')).toBe(SQLITE_DENY);
      for (const mode of ['own', 'read', 'write'] as const)
        expect(authorize(mode, ACTION.READ, table, 'pgno')).toBe(SQLITE_DENY);
    }
  });

  it('lets a migration read page_size (rtree asks) but never set it', () => {
    expect(authorizeMigration(ACTION.PRAGMA, 'page_size', null)).toBe(SQLITE_OK);
    expect(authorizeMigration(ACTION.PRAGMA, 'page_size', '65536')).toBe(SQLITE_DENY);
  });
});
