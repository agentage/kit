import { describe, expect, it } from 'vitest';
import { ownedTableSql, ownedTableStatements, SUB } from './pg-rule.js';

describe('the owned-table rule', () => {
  it('is six statements for a table, with the owner column; the rule is one text joined', () => {
    const table = ownedTableStatements('notes', 'admin_x');
    expect(table).toHaveLength(6);
    expect(table[0]).toBe(
      'alter table "public"."notes" add column if not exists owner text not null default agentage.caller(), enable row level security, force row level security'
    );
    expect(table[1]).toContain('alter column owner set default agentage.caller()');
    expect(table[2]).toBe('drop policy if exists agentage_owner on "public"."notes"');
    expect(table[3]).toBe(
      `create policy agentage_owner on "public"."notes" as restrictive using (owner = (select agentage.caller()) or current_user = 'admin_x') with check (owner = (select agentage.caller()) or current_user = 'admin_x')`
    );
    expect(table[5]).toBe(
      'create policy agentage_all on "public"."notes" using (true) with check (true)'
    );
    expect(ownedTableSql('notes', 'admin_x')).toBe(table.join(';\n'));
  });

  // A partition gets owner from its parent, and needs its own policies.
  it('adds no column to a partition, and quotes what it names', () => {
    const partition = ownedTableStatements('notes', 'admin_x', { partition: true });
    expect(partition[0]).not.toContain('add column');
    expect(partition.slice(1)).toEqual(ownedTableStatements('notes', 'admin_x').slice(1));
    expect(ownedTableStatements('a"b', "a'b")[0]).toContain('"public"."a""b"');
    expect(ownedTableStatements('t', "a'b")[3]).toContain("current_user = 'a''b'");
    expect(ownedTableStatements('t', 'x', { schema: 'app' })[0]).toContain('"app"."t"');
  });

  it('takes the sub rule of the user token: no separator of a value mixes the parts', () => {
    for (const sub of ['usr_a', 'A', '0-9_']) expect(SUB.test(sub)).toBe(true);
    for (const sub of ['', 'usr|b', ' a', 'a b', '-a', 'a'.repeat(65)])
      expect(SUB.test(sub)).toBe(false);
  });
});
