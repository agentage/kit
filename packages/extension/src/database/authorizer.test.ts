import { describe, expect, it } from 'vitest';
import { ACTION, authorize, SQLITE_DENY, SQLITE_OK } from './authorizer.js';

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
    for (const action of [ACTION.PRAGMA, CREATE_TEMP_TABLE, ACTION.INSERT, ACTION.SAVEPOINT])
      expect(authorize('read', action, 't', null)).toBe(SQLITE_DENY);
  });
});
